import { describe, expect, it } from "vitest";
import { ServerCore } from "@/engine/server";

const lane = { session: "test", lane: "pulse" };

describe("server: idempotency keys (never apply the same action twice)", () => {
  it("records a delivery only once when retried with the same key", () => {
    const core = new ServerCore();
    const first = core.handle("deliver", { ...lane, orderId: "1", key: "deliver-1" }) as { replay: boolean };
    const retry = core.handle("deliver", { ...lane, orderId: "1", key: "deliver-1" }) as { replay: boolean };
    const stats = core.handle("stats", lane) as { deliveries: Record<string, number> };
    expect(first.replay).toBe(false);
    expect(retry.replay).toBe(true);
    expect(stats.deliveries["1"]).toBe(1);
  });

  it("WITHOUT a key, a retry creates a duplicate (this is the bug WebPulse prevents)", () => {
    const core = new ServerCore();
    core.handle("deliver", { ...lane, orderId: "1" });
    core.handle("deliver", { ...lane, orderId: "1" });
    const stats = core.handle("stats", lane) as { deliveries: Record<string, number> };
    expect(stats.deliveries["1"]).toBe(2);
  });

  it("charges a customer only once for a retried payment with the same key", () => {
    const core = new ServerCore();
    const a = core.handle("pay", { ...lane, orderId: "4", amount: 560, key: "pay-4" }) as { paymentId: string };
    const b = core.handle("pay", { ...lane, orderId: "4", amount: 560, key: "pay-4" }) as { paymentId: string; replay: boolean };
    const stats = core.handle("stats", lane) as { charges: Record<string, number> };
    expect(b.replay).toBe(true);
    expect(b.paymentId).toBe(a.paymentId);
    expect(stats.charges["4"]).toBe(1);
  });

  it("payment status check says not_found before the bank saw it, success after", () => {
    const core = new ServerCore();
    expect(core.handle("payStatus", { ...lane, key: "pay-9" })).toEqual({ status: "not_found" });
    core.handle("pay", { ...lane, orderId: "9", amount: 100, key: "pay-9" });
    expect(core.handle("payStatus", { ...lane, key: "pay-9" })).toMatchObject({ status: "success", orderId: "9" });
  });

  it("keeps different demo sessions apart", () => {
    const core = new ServerCore();
    core.handle("deliver", { session: "a", lane: "pulse", orderId: "1", key: "k" });
    const other = core.handle("stats", { session: "b", lane: "pulse" }) as { deliveries: Record<string, number> };
    expect(other.deliveries["1"]).toBeUndefined();
  });
});
