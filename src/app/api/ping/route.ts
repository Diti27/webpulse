// Tiny endpoint the SDK times to measure real round-trip latency.
export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ t: Date.now() }, { headers: { "Cache-Control": "no-store" } });
}
