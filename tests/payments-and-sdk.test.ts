import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocalTransport, ServerCore } from "@/engine/server";
import { createPulse } from "@/sdk/pulse";

const lane = { session: "pay-test", lane: "pulse" };

describe("payments: the server never charges twice for one key", () => {
  it("5 simultaneous requests with the same key → 1 charge", async () => {
    const core = new ServerCore();
    const t = new LocalTransport(core, "pay-test", "pulse");
    const results = await Promise.all(Array.from({ length: 5 }, () => t.call<{ paymentId: string }>("pay", { orderId: "7", amount: 300, key: "pay-7" })));
    const stats = core.handle("stats", lane) as { charges: Record<string, number> };
    expect(stats.charges["7"]).toBe(1);
    expect(new Set(results.map((r) => r.paymentId)).size).toBe(1); // everyone gets the same payment back
  });

  it("reply lost → status check says success → no second charge", () => {
    const core = new ServerCore();
    core.handle("pay", { ...lane, orderId: "8", amount: 450, key: "pay-8" }); // reached the bank, reply lost
    const status = core.handle("payStatus", { ...lane, key: "pay-8" }) as { status: string };
    expect(status.status).toBe("success"); // the app must NOT charge again
    const stats = core.handle("stats", lane) as { charges: Record<string, number> };
    expect(stats.charges["8"]).toBe(1);
  });

  it("request never reached the bank → status not_found → safe retry with the SAME key charges once", () => {
    const core = new ServerCore();
    expect((core.handle("payStatus", { ...lane, key: "pay-9" }) as { status: string }).status).toBe("not_found");
    core.handle("pay", { ...lane, orderId: "9", amount: 120, key: "pay-9" });
    core.handle("pay", { ...lane, orderId: "9", amount: 120, key: "pay-9" }); // an extra accidental retry
    const stats = core.handle("stats", lane) as { charges: Record<string, number> };
    expect(stats.charges["9"]).toBe(1);
  });

  it("different orders get different charges (keys don't collide)", () => {
    const core = new ServerCore();
    core.handle("pay", { ...lane, orderId: "1", amount: 100, key: "pay-1" });
    core.handle("pay", { ...lane, orderId: "2", amount: 100, key: "pay-2" });
    const stats = core.handle("stats", lane) as { charges: Record<string, number> };
    expect(stats.charges).toEqual({ "1": 1, "2": 1 });
  });
});

// ---------------------------------------------------------------------------------------------
// The browser SDK, tested against a fake fetch and an in-memory localStorage.

class MemoryStorage {
  private m = new Map<string, string>();
  getItem(k: string) {
    return this.m.has(k) ? this.m.get(k)! : null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}

describe("SDK: protected writes", () => {
  let sent: { url: string; key: string | null }[];

  beforeEach(() => {
    sent = [];
    vi.stubGlobal("localStorage", new MemoryStorage());
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        sent.push({ url, key: headers["Idempotency-Key"] ?? null });
        return new Response("{}", { status: 200 });
      }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it("online: sends immediately with an Idempotency-Key header", async () => {
    const pulse = createPulse();
    const r = await pulse.fetch("/api/rpc/deliver", { method: "POST", body: "{}", priority: "critical" });
    expect(r.status).toBe("sent");
    expect(sent).toHaveLength(1);
    expect(sent[0].key).toBeTruthy();
  });

  it("offline: keeps the write on the device (survives a 'reload'), then syncs it with the SAME key", async () => {
    const pulse = createPulse({ storageKey: "t1" });
    pulse.setFaults({ offline: true });
    const r = await pulse.fetch("/api/rpc/deliver", { method: "POST", body: "{}", priority: "critical", idempotencyKey: "k-42" });
    expect(r.status).toBe("queued");
    expect(sent.filter((x) => x.url.includes("deliver"))).toHaveLength(0);

    const afterReload = createPulse({ storageKey: "t1" }); // new instance reads the stored outbox
    expect(afterReload.outbox.map((e) => e.key)).toEqual(["k-42"]);
    await afterReload.flush();
    const deliveries = sent.filter((x) => x.url.includes("deliver"));
    expect(deliveries).toEqual([{ url: "/api/rpc/deliver", key: "k-42" }]);
    expect(afterReload.outbox).toHaveLength(0);
  });

  it("failure in flight: outcome unknown → kept and retried with the same key", async () => {
    let first = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        sent.push({ url, key: headers["Idempotency-Key"] ?? null });
        if (first) {
          first = false;
          throw new TypeError("network error"); // the reply never arrived
        }
        return new Response("{}", { status: 200 });
      }),
    );
    const pulse = createPulse({ storageKey: "t2" });
    const r = await pulse.fetch("/api/rpc/pay", { method: "POST", body: "{}", idempotencyKey: "pay-1" });
    expect(r.status).toBe("unknown");
    await pulse.flush();
    expect(sent.map((x) => x.key)).toEqual(["pay-1", "pay-1"]); // same key both times → server applies it once
    expect(pulse.outbox).toHaveLength(0);
  });

  it("a server refusal (4xx) is reported, not retried forever", async () => {
    // probes succeed (network is fine), but the server refuses this particular request
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response("{}", { status: url.includes("/api/ping") ? 200 : 400 })));
    const pulse = createPulse({ storageKey: "t3" });
    pulse.setFaults({ offline: true });
    await pulse.fetch("/api/rpc/x", { method: "POST", body: "{}" });
    const rejected = vi.fn();
    pulse.on("rejected", rejected); // listen before the connection returns (sync starts automatically)
    pulse.setFaults({ offline: false });
    await pulse.probe(); // two good probes in a row → back online
    await pulse.probe();
    await pulse.flush();
    // the automatic sync may still be finishing — wait for it
    await vi.waitFor(() => expect(rejected).toHaveBeenCalledTimes(1));
    expect(pulse.outbox).toHaveLength(0);
  });
});
