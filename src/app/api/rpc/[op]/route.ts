// REST endpoint for the demo apps: POST /api/rpc/{op}
// The business logic lives in src/engine/server.ts so it can be unit-tested and benchmarked.
import { ServerCore } from "@/engine/server";

const g = globalThis as unknown as { __webpulseCore?: ServerCore };
const core = (g.__webpulseCore ??= new ServerCore());

export async function POST(req: Request, ctx: { params: Promise<{ op: string }> }) {
  const { op } = await ctx.params;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  // Standard Idempotency-Key header (used by the SDK) — same meaning as a "key" field in the body.
  const headerKey = req.headers.get("idempotency-key");
  if (headerKey && body.key === undefined) body.key = headerKey;
  try {
    return Response.json(core.handle(op, body) ?? null);
  } catch (e) {
    return Response.json({ error: String(e) }, { status: 400 });
  }
}
