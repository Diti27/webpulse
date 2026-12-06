import type { Transport } from "@/engine/server";

/** Browser transport: calls the real Next.js API. The simulated network decides if the reply "arrives". */
export class HttpTransport implements Transport {
  constructor(
    private session: string,
    private lane: string,
  ) {}

  async call<T>(op: string, body: Record<string, unknown> = {}): Promise<T> {
    const res = await fetch(`/api/rpc/${op}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, session: this.session, lane: this.lane }),
    });
    return (await res.json()) as T;
  }
}
