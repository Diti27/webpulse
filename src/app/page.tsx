import Link from "next/link";

const PILLARS = [
  {
    icon: "🔮",
    title: "Predict",
    text: "Dead zones are places, not accidents. WebPulse combines live probes, the signal trend and a crowd-sourced coverage map with your speed and direction to say “network drop in 15 s”.",
  },
  {
    icon: "🛡️",
    title: "Protect",
    text: "Before the drop it prefetches what you need inside a download budget, queues low-priority calls, compresses payloads, lowers media quality and moves AI on-device.",
  },
  {
    icon: "♻️",
    title: "Recover",
    text: "Every action carries an idempotency key, so nothing is lost and nothing happens twice. A payment with an unknown outcome is verified — never shown as “failed”, never charged twice.",
  },
];

const COVERAGE = [
  ["Resource loading", "Smart download budget (knapsack by value per KB)"],
  ["API calls", "Priority outbox: critical · normal · can-wait, with safety classes"],
  ["Synchronization frequency", "2 s → 5 s → 15 s → paused, batched"],
  ["Media quality", "Full → Lite → Text-only degradation ladder"],
  ["Data compression", "Compressed batches; photos shrink before upload"],
  ["Caching", "Pre-cache before the drop; offline-ready state"],
  ["Computation location", "Live captions: cloud speech-to-text → on-device processing before a tunnel (simulated)"],
];

export default function Home() {
  return (
    <main className="mx-auto max-w-5xl px-5 py-12 space-y-14">
      <section className="space-y-5">
        <p className="text-sky-400 font-semibold tracking-wide">WEBPULSE · PREDICTIVE NETWORK-AWARE WEB APPS</p>
        <h1 className="text-4xl md:text-5xl font-bold leading-tight">
          A weather forecast <br className="hidden md:block" />
          for your internet.
        </h1>
        <p className="text-lg text-slate-300 max-w-3xl">
          Today&apos;s apps react <i>after</i> the network fails: spinners, lost work, a payment shown as failed that actually went through. WebPulse
          sees the drop coming and restructures the app before it happens — so riders don&apos;t lose deliveries, customers are never charged twice,
          and a deaf user&apos;s live captions don&apos;t go silent in a tunnel.
        </p>
        <div className="flex flex-wrap gap-3">
          <Link href="/demo" className="rounded-xl bg-sky-500 px-5 py-3 font-semibold text-slate-950 hover:bg-sky-400">
            ▶ Open the live demo
          </Link>
          <Link href="/results" className="rounded-xl border border-sky-500/50 px-5 py-3 font-semibold hover:bg-slate-900">
            📊 Results on real-world data
          </Link>
          <Link href="/live" className="rounded-xl border border-emerald-500/50 px-5 py-3 font-semibold hover:bg-slate-900">
            📡 Live mode (your real network)
          </Link>
          <a href="/examples/notes.html" className="rounded-xl border border-violet-500/50 px-5 py-3 font-semibold hover:bg-slate-900">
            🧩 SDK in a separate app
          </a>
          <a href="#how" className="rounded-xl border border-slate-700 px-5 py-3 font-semibold hover:bg-slate-900">
            How it works
          </a>
        </div>
      </section>

      <section id="how" className="grid gap-4 md:grid-cols-3">
        {PILLARS.map((p) => (
          <article key={p.title} className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
            <div className="text-3xl" aria-hidden>
              {p.icon}
            </div>
            <h2 className="mt-2 text-xl font-bold">{p.title}</h2>
            <p className="mt-2 text-slate-300 text-sm leading-relaxed">{p.text}</p>
          </article>
        ))}
      </section>

      <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
        <h2 className="text-xl font-bold">What changes before the drop</h2>
        <table className="mt-4 w-full text-sm">
          <tbody>
            {COVERAGE.map(([k, v]) => (
              <tr key={k} className="border-t border-slate-800">
                <th scope="row" className="py-2 pr-4 text-left font-medium text-slate-200 w-56">
                  ✅ {k}
                </th>
                <td className="py-2 text-slate-300">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="grid gap-4 md:grid-cols-2">
        <article className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
          <h2 className="text-lg font-bold">Why existing tools aren&apos;t enough</h2>
          <ul className="mt-3 space-y-2 text-sm text-slate-300">
            <li>• The Network Information API reports only the current state, and only in Chromium browsers.</li>
            <li>• Sync engines save data offline but retry blindly — they don&apos;t know a payment is unsafe to repeat.</li>
            <li>• Monitoring tools report failures after users have already suffered them.</li>
          </ul>
        </article>
        <article className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
          <h2 className="text-lg font-bold">Where this goes</h2>
          <ol className="mt-3 space-y-2 text-sm text-slate-300">
            <li>1. SDK — any web app becomes network-aware in a few lines.</li>
            <li>2. Live connectivity map — every trip improves the forecast for everyone.</li>
            <li>3. Forecast API — for payments, logistics, ed-tech and assistive tech.</li>
          </ol>
        </article>
      </section>

      <footer className="text-xs text-slate-400">
        Network degradation in the demo is simulated (seeded and reproducible). Payments use a mock gateway; no real money moves.
      </footer>
    </main>
  );
}
