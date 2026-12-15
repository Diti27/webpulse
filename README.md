# WebPulse: a forecast for your internet

[![CI](https://github.com/Diti27/webpulse/actions/workflows/ci.yml/badge.svg)](https://github.com/Diti27/webpulse/actions/workflows/ci.yml)

> Apps react **after** the network fails. WebPulse sees the drop coming, restructures the app before it happens, and recovers safely. Nothing gets lost, nothing gets charged twice, and live captions keep running in a tunnel.

**Track:** Web Development · **Problem statement:** SNH-WD-04 *WebPulse: Predictive Network-Aware Application*

| Page | What it shows |
|---|---|
| `/` | The idea: Predict · Protect · Recover |
| `/demo` | Simulated delivery trip: normal app vs. WebPulse side by side (`/demo?autoplay=8` starts at 8×) |
| `/results` | **Evaluation on 78 real recorded trips** (public research dataset, leave-one-out) |
| `/live` | **Your real network**: the SDK measures this browser's connection and protects writes (try turning Wi-Fi off) |
| `/examples/notes.html` | **A separate tiny app** (plain HTML/JS, no React) that uses the SDK bundle `/sdk/webpulse.js` (8 KB) |

![Live demo](docs/screenshots/demo.png)

## How it works

```mermaid
flowchart LR
  subgraph SENSE
    P[Timed probes<br/>every 1–2 s]
    G[GPS position<br/>+ speed]
  end
  subgraph FORECAST
    L[Live state<br/>with hysteresis]
    T[Trend layer<br/>signal falling?]
    M[Map layer<br/>known bad places ahead]
  end
  subgraph ACT["ACT (7 levers)"]
    A1[Prefetch within<br/>download budget]
    A2[Priority outbox]
    A3[Sync rate · media ·<br/>compression · cache]
    A4[Cloud → on-device<br/>processing]
  end
  subgraph RECOVER
    R1[Idempotency keys:<br/>never twice]
    R2[Unknown payment →<br/>verify, never re-charge]
  end
  P --> L & T
  G --> M
  L & T & M --> F{{"Forecast:<br/>weak spot in ~15 s"}}
  F --> A1 & A2 & A3 & A4
  A2 --> R1 & R2
  R1 & R2 -. "results update the crowd map" .-> M
```

## The idea in one paragraph
Network drops look random, but for people on the move they mostly aren't. Basements, tunnels, flyovers and lifts are **places**, and they're bad every day. WebPulse combines three signals into a short-term forecast like *"weak spot in ~15 s, unusable on 41% of past trips here"*:
1. **Live probes:** tiny timed requests. They work in every browser, unlike `navigator.connection`.
2. **Trend:** a linear regression over the last 6 s, debounced (must persist 2 probes). Noisy on real data, so it only triggers **silent, cheap** adaptations, never user alerts.
3. **Crowd-sourced coverage map plus position, speed and heading:** "dead zone 120 m ahead at 8 m/s, so about 15 s".

The app then changes **the 7 things the problem statement lists** before the drop, and recovers safely afterwards.

## What it changes before the drop
| Lever | What WebPulse does |
|---|---|
| Resource loading | **Download budget**: `kbps × seconds-until-drop × safety`. It picks items by value per KB (greedy knapsack), so order details and map tiles come first and the promo video is skipped. |
| API calls | **Priority outbox**: critical, normal, can-wait. Low-priority calls are deferred when the network is weak. |
| Sync frequency | 2 s → 5 s → 15 s → paused, with location points batched locally (none lost) |
| Media quality | Ladder: full (1.2 MB photo) → lite (250 KB) → text (120 KB) |
| Data compression | Batched payloads compressed (about 65% smaller) |
| Caching | Pre-cache before the drop, then switch to "offline-ready" |
| Computation location | **Live captions for a deaf user**: cloud speech-to-text → on-device processing (model downloaded while the signal is still good; **simulated** in this prototype) |

## Safe recovery (the part sync engines don't do)
- Every action carries an **idempotency key**. Retries are applied at most once on the server, so there are no duplicate deliveries.
- **Payments have a fourth state, `unknown`.** If the reply is lost, the request may still have charged the customer. WebPulse never shows "failed" and never re-charges. It **verifies the status** after reconnecting, with a delay and back-off (modelled on NPCI's status-check rules, scaled down), then re-sends with the *same key* only if the bank never saw it.
- **Forecast plus safety:** if a drop is predicted mid-payment, the rider is told the payment may need verification; it is still sent (holding it back only wasted time in our tests), and the server-side key makes a retry safe.
- **Server-authoritative:** keys are enforced **on the server**, the status check is a server endpoint, and an uncertain outcome is never treated as success. (Prototype storage is in memory; production needs a database with a unique constraint.)

## Measured results (simulated trip)
Three apps ride the same route on the same simulated network, averaged over 10 seeded trips (`npm run bench`). The middle column is a **strong baseline**: the same offline-first app with a durable queue, idempotency keys and payment verification, but **no prediction**. It isolates what prediction adds.

| Metric (average per trip) | Normal app | Offline-first, no prediction | WebPulse |
|---|---:|---:|---:|
| Errors shown to rider | 5.0 | 2.0 | **0.0** |
| Lost actions (never reached server) | 1.0 | 0.0 | **0.0** |
| Customers charged twice | 2.0 | 0.0 | **0.0** |
| Time rider stuck waiting (s) | 70.9 | 22.2 | **16.0** |
| Caption gap for deaf user (s, simulated captions) | 57.2 | 55.6 | **0.0** |
| Location points lost | 26.9 | 0.0 | **0.0** |
| Data uploaded (MB) | 5.00 | 3.07 | **1.48** |
| Failed network requests | 69.0 | 54.9 | **23.1** |

**Reading it honestly:** no lost work and no double charges come from good offline engineering; the baseline has them too. Prediction's own contribution is preparing *before* the drop: on-device captions in time, orders prefetched so they open inside dead zones, less waiting, less data. On this synthetic route 75% of drops are warned at least 3 s ahead. The miss is the *unmapped lift*, a sudden drop no map knows about; after one trip the crowd map learns it (4/4 warned on the next trip).

## Results on real-world data (`/results` page)
WebPulse was evaluated on **78 real recorded commute trips** from the public HSDPA dataset by Riiser et al. (ACM MMSys 2013, Oslo, 3G): metro, tram, bus, ferry and car, **19 hours, 68,236 one-second measurements with GPS**. The method is **leave-one-out**: each trip is tested against a crowd map built only from the *other* trips on its route.

| Real trips, average per trip | Normal app | Offline-first, no prediction | WebPulse | Prediction adds |
|---|---:|---:|---:|---:|
| Caption gap for a deaf user (s, simulated captions) | 35.3 | 35.1 | **9.4** | −73% |
| Failed network requests | 36.3 | 30.6 | **19.2** | −37% |
| Time rider stuck waiting (s) | 17.3 | 11.2 | **10.8** | −4% |
| Data uploaded (MB) | 13.6 | 12.8 | **11.2** | −13% |
| Location points lost | 13.2 | 0 | **0** | — |

**Prediction quality on real outages** (unusable, under 100 kbps, for at least 5 s; 75 outages in the test trips):

| Approach | Recall | Precision | F1 | False alerts / hour | Median lead |
|---|---:|---:|---:|---:|---:|
| Reactive app | 0% | — | — | 0 | — |
| Trend layer only | 8% | 2.2% | 0.03 | 64 | — |
| Map layer only | 21% | 9.0% | 0.13 | 5.1 | — |
| **WebPulse user alerts** (map-backed; trend = silent caution) | **21.3%** (16 of 75) | **9.0%** | **0.13** | **5.1** | **10 s** |

- Recall = outages alerted at least 3 s ahead. Precision = alerts followed by a real outage within 30 s. Warnings less than 10 s apart count as one alert.
- **Tiered response:** the trend layer alone gives about 64 false alarms per hour on this noisy 3G data, so it never raises user alerts; it only switches on cheap, invisible savings (compression, slower sync, lighter media).
- **Honest labels:** alerts show the spot's real track record ("unusable on X% of past trips here") instead of an uncalibrated "% confidence". Calibration check: when the label said 20–40% / 40–60% / 60–80% / 80–100%, trouble really followed 46% / 81% / 71% / 95% (based on 2,505 / 316 / 643 / 56 warning-seconds) of the time. This is a sanity check, not proof of calibrated probabilities: groups differ in size, neighbouring seconds are related, and the middle two groups are out of order. In every group, trouble followed at least as often as the label said.
- The predictor is a transparent **algorithm** (map lookup + debounced trend line), **not** a trained machine-learning model.
- **Warning times** for the 16 alerted outages: 3–5 s: 6 · 5–10 s: 2 · 10–20 s: 3 · 20–30 s: 1 · 30–60 s: 4 (median 10 s, middle half 3–25 s).
- **Sensitivity:** the default (alert if a spot was bad on at least 25% of past visits) keeps false alerts near 5/hour. At 10% it catches 45% of outages but with about 18 false alerts/hour. All settings were measured on the same data, so the differences are indicative.
- **Small sample:** 16 of 75 outages means the true recall could be roughly 14–32%.
- Prediction is an *extra preparation layer*; the reactive safeguards still protect the app when it misses.

Reproduce with `npm run evaluate`. The raw logs and citation are in `data/`.

![Results on real data](docs/screenshots/results.png)

## Live mode and real offline support (`/live`)
- **The SDK on the real network:** `src/sdk/pulse.ts` probes the browser's actual connection (`/api/ping`), runs the same forecaster, and sends writes with an `Idempotency-Key` header. Offline or degraded writes go to a **persistent outbox** (survives a reload) and sync automatically, recorded **once** on the server.
- **Service Worker** (`public/sw.js`, production build): pages and their assets are cached, so `/`, `/demo`, `/results` and `/live` **open with no network at all**. This was verified in headless Edge with the network switched off.
- **Fault injection switches** (clearly labelled as simulated) let you demo offline, high latency and packet loss without unplugging.
- **Probe cost (measured):** about 0.34 KB downloaded per probe plus about 0.5 KB of request headers (estimate), so roughly **1.5 MB per hour** at one probe every 2 s. Probes slow to one every 15 s while the tab is in the background.
- **Separate app proof:** `/examples/notes.html` is plain HTML/JS that loads only the 8 KB bundle (`npm run build:sdk`) and gets the same protected, never-duplicated writes.

```ts
import { createPulse } from "@/sdk/pulse";
const pulse = createPulse();
pulse.start();
pulse.on("forecast", (f) => showBanner(f.level, f.etaS));
const r = await pulse.fetch("/api/rpc/deliver", { method: "POST", priority: "critical", body });
// r.status: "sent" | "queued" (kept on device) | "unknown" (retried safely with the same key)
```

![Live mode](docs/screenshots/live.png)

## Quality
- **37 automated tests** (`npm test`): forecast layers (incl. debounce and tiered alerts), download budget, lever decisions, idempotent server, simultaneous duplicate payments, lost-reply and never-reached payment cases, the SDK outbox (offline → reload → sync with the same key, unknown outcomes, 4xx rejections), a full trip, crowd-map learning, and the dataset parser.
- **Lighthouse: 100 Accessibility · 100 Best Practices · 100 SEO** on all four pages (mobile mode).
- Responsive layout, keyboard-usable controls, ARIA live regions for the forecast banner and logs.

## Architecture
```
src/engine/            framework-free TypeScript (testable, benchmarkable)
  world.ts             route, dead zones, crowd-sourced coverage map (learns from every trip)
  network.ts           simulated link: latency, bandwidth, loss, drops, lost replies
  clock.ts             simulated clock (1×–8× in the UI, max speed in the benchmark)
  server.ts            backend logic with idempotency keys (+ in-process transport)
  pulse/forecast.ts    SENSE → FORECAST (live + trend + map layers, hysteresis)
  pulse/policy.ts      ACT: lever table + download-budget planner
  clients.ts           NormalApp vs PulseApp (outbox, payment verifier, prefetcher, captions)
  simulation.ts        runs both apps on the same trip, scores them, checks forecast accuracy
  dataset/             real-trace parser + replay (leave-one-out)
src/sdk/pulse.ts       browser SDK: real probes, persistent outbox, Idempotency-Key, fault injection
sdk-entry/browser.ts   entry for the standalone 8 KB bundle (public/sdk/webpulse.js)
public/examples/       separate plain-HTML app that uses the bundle
src/app/api/rpc/[op]   Next.js REST API using the same server logic (+ /api/ping for probes)
src/app/demo           simulated demo: map, forecast, adaptation panel, scoreboard, benchmark
src/app/results        evaluation on the real dataset
src/app/live           the SDK on your real network
public/sw.js           Service Worker for offline use
scripts/bench.ts       headless benchmark (N seeded trips)
scripts/evaluate-dataset.ts  real-data evaluation → src/data/dataset-results.json
tests/                 Vitest test suite
```

**Why simulate the network?** The problem statement asks for *"measurable improvement under simulated network degradation"*. A seeded simulation makes every result reproducible. The same trip with the same seed always gives the same numbers. API calls go to the real backend; the simulated link only decides whether each request and reply arrives.

## Run it
```bash
npm install
npm run dev          # http://localhost:3000  → /demo, /results, /live
npm run build && npm start   # production mode (Service Worker / offline support is active only here)
npm run bench -- 20  # headless benchmark, 20 trips
npm test             # 37 automated tests
npm run evaluate     # re-run the real-dataset evaluation
```

## Demo script (3 minutes)
1. **Hook:** "For a deaf person using live captions, losing network means suddenly losing the conversation."
2. Press **Start trip**. The banner turns orange: *"Degradation in 15 s"*. The adaptation panel lights up.
3. **Basement:** the normal app shows *"Payment failed"* and re-charges the customer. WebPulse verifies with the server and charges once.
4. **Tunnel:** captions in the normal app stop, while WebPulse runs them on-device. Delivery #3 is lost in the normal app and synced automatically by WebPulse.
5. **Lift (unmapped):** WebPulse shows *"❓ unknown, verifying"*, then *"✅ verified with the server: charged once"*.
6. **Click the route** to add your own dead zone. Then **Run 20-trip benchmark**. Then **Replay with learned map**.

## Known limits and roadmap
Limits: simulated network in `/demo`; mock payment gateway; simulated on-device captions; 2010–11 Norwegian 3G data (a historical proof of concept, not Indian 4G/5G); in-memory server storage; outbox in localStorage (IndexedDB + cross-tab locking is the production choice); no Background Sync yet.

Roadmap: SDK published on npm, a real Whisper-tiny model via transformers.js, Background Sync so the outbox flushes even after the tab is closed, recording Indian commute traces (metro, underpasses) for a live India connectivity map, a forecast API for payments, logistics, ed-tech and assistive tech, and an SMS fallback for critical updates.
