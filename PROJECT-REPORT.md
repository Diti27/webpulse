# WebPulse: Complete Project Report

*Everything done in this project, from choosing the topic to the final measured results.*

| | |
|---|---|
| **Hackathon** | SpectoV (SpectoVX Assistive Technology) National Hackathon, Web Development track |
| **Purpose** | Screening round for the Web Development internship |
| **Problem statement** | SNH-WD-04, *WebPulse: Predictive Network-Aware Application* |
| **Project folder** | `Desktop\specto\webpulse` |
| **Status** | Application built, tested and evaluated. Submission package (GitHub, live link, video, slides) still to do. |

---

## Contents
1. [Choosing the topic](#1-choosing-the-topic)
2. [The idea](#2-the-idea)
3. [What was built](#3-what-was-built)
4. [How it works](#4-how-it-works)
5. [Real-world dataset](#5-real-world-dataset)
6. [How the evaluation works](#6-how-the-evaluation-works)
7. [Final results](#7-final-results)
8. [Improvements after an external review](#8-improvements-after-an-external-review)
9. [Quality and testing](#9-quality-and-testing)
10. [Technology used](#10-technology-used)
11. [Project structure](#11-project-structure)
12. [How to run everything](#12-how-to-run-everything)
13. [Honest limits](#13-honest-limits)
14. [Prepared answers for judges](#14-prepared-answers-for-judges)
15. [Timeline of work](#15-timeline-of-work)
16. [What is left](#16-what-is-left)

---

## 1. Choosing the topic

Five topics were offered in the Web Development track:

| # | Topic | Decision |
|---|---|---|
| 1 | StateSync: websites that resume themselves | Solid, but many sync tools exist and likely a crowded choice |
| 2 | WebMorph: UI that reshapes around intent | Close to existing "generative UI" tools |
| 3 | DataShadow: privacy-first data handling | Good market, hard to demo visually |
| **4** | **WebPulse: predictive network-aware app** | **Chosen** |
| 5 | WebIntentOS: intent-based navigation | Most crowded (AI-agent trend) |

**Why Topic 4:**
- Few participants are likely to pick it, because it sounds hard and is not an "AI wrapper".
- It shows real web engineering: offline support, queues, caching, prediction, and measurement.
- It solves real problems: lost work in dead zones, double payments, live captions cutting out.
- It connects to SpectoV's assistive-technology mission ("help people see, hear and move"). For a deaf user relying on live captions, losing network means losing the conversation.

## 2. The idea

> **"Don't wait for the network to fail. Prepare the application before it does."**
> Predict · Protect · Recover

Network drops look random, but for people on the move many of them aren't. Basements, tunnels, flyovers and lifts are *places* that are bad every day. WebPulse acts like a **weather forecast for the internet**:

- **Predict:** notice a weak spot coming, a few seconds ahead
- **Protect:** prepare the app before the drop (download what's needed, queue actions, shrink data, switch to offline mode)
- **Recover:** sync safely afterwards, so nothing is lost and nothing happens twice

## 3. What was built

### Five pages and parts
| Part | Address | What it shows |
|---|---|---|
| Home | `/` | The idea and how it works |
| Simulated demo | `/demo` | A delivery rider's trip through dead zones, run through **three apps side by side** on the same network |
| Results on real data | `/results` | Evaluation on **78 real recorded trips** |
| Live mode | `/live` | Uses **your real internet connection**; turn off Wi-Fi and nothing is lost |
| Separate example app | `/examples/notes.html` | A tiny plain-HTML "Field Notes" app that uses WebPulse as one 8 KB file |

### The three apps compared in the demo
1. **Normal app:** reacts only after failures, retries blindly
2. **Offline-first app, no prediction (strong baseline):** has the safe queue, duplicate protection and payment checks, but does not predict anything
3. **WebPulse:** the same as #2, plus prediction

Comparing #2 and #3 shows exactly what **prediction** adds, rather than just comparing against a weak app.

### All 7 required adaptations
| Requirement | What WebPulse does |
|---|---|
| Resource loading | Downloads the most valuable items that fit a "download budget" (speed × time left before the drop) |
| API calls | Priority queue: critical, normal, can-wait |
| Synchronisation frequency | Every 2 s → 5 s → 15 s → paused, sent in batches |
| Media quality | Full photo (1.2 MB) → lite (250 KB) → text-only (120 KB) |
| Data compression | Compresses outgoing data |
| Caching | Saves what's needed next before the drop |
| Computation location | Live captions move from cloud to on-device before a tunnel (**simulated**) |

The demo has an **Adaptation Panel** that lights up each of the 7 as it switches on.

### Safety features
- **Never applied twice:** every action has a unique key (Idempotency-Key), enforced **on the server**.
- **Safe payments:** if the reply is lost mid-payment, the app shows *"verifying"* (never "failed"), checks the real status with the server, and never charges twice. Uses a **mock** payment gateway.
- **Nothing lost offline:** actions are stored on the device, survive a page reload, and sync automatically.
- **Works offline:** a Service Worker lets the pages open with no internet at all.

### Extra demo features
- **Chaos Lab:** click anywhere on the route to add your own sudden dead zone.
- **Learning map:** after one trip, the map learns an unknown dead spot (3 of 4 drops warned on trip 1, then 4 of 4 on the replay).
- **In-browser benchmark:** runs 20 trips in a few seconds and averages the results.
- **Autoplay:** `/demo?autoplay=8` starts the trip at 8× speed for presentations.

## 4. How it works

```
 SENSE                 FORECAST                         ACT (7 levers)           RECOVER
 Timed probes  ──►  Live state (offline? yes/no)  ──►  Prefetch in budget    ──► Same key on retry
 every 1–2 s        Trend: is signal falling?          Priority queue            (server ignores repeats)
 GPS + speed   ──►  Map: known weak spot ahead?        Sync · media · compress   Unknown payment →
                                                       Cloud → device            verify, never re-charge
```

### The three forecast signals
1. **Live probes:** tiny timed requests to `/api/ping`. They work in every browser, unlike the Network Information API, which is Chrome-only.
2. **Trend:** is the signal falling fast? It must keep falling for 2 probes in a row (debounced). On real data it is noisy, so it only triggers **silent, cheap** changes (compression, slower sync, lighter media), never user alerts.
3. **Crowd map:** a map of weak spots built from earlier trips. Combined with position and speed it gives *"weak spot in ~15 s"*. **Only the map triggers user alerts**, labelled with the spot's real track record, for example *"unusable on 41% of past trips here"*.

### Tiered response
| Signal | What the user sees | What the app does |
|---|---|---|
| Map says a weak spot is near | ⚠️ Alert with real track record | Full preparation: prefetch, offline-ready, on-device captions |
| Only the trend is falling | Quiet message, no alert | Cheap savings only |
| Signal gone | 🔴 Offline-first mode | Everything kept on the device |

## 5. Real-world dataset

| | |
|---|---|
| **Name** | Commute Path Bandwidth Traces from 3G Networks (HSDPA) |
| **Authors** | H. Riiser, P. Vigmostad, C. Griwodz, P. Halvorsen |
| **Published** | ACM MMSys 2013, DOI 10.1145/2483977.2483991 |
| **Source** | Public mirror at skulddata.cs.umass.edu/traces/mmsys/2013/pathbandwidth/ |
| **Recorded** | Sep 2010 – Apr 2011, Telenor 3G, Oslo, Norway |
| **Contents** | 86 trips, 11 routes (metro, tram, bus, ferry, train, car), 25.9 hours |
| **Each line** | One second: time, GPS latitude/longitude, bytes received |
| **Stored in** | `data/hsdpa/` (86 text files, 4.8 MB), citation in `data/README.md` |

**Why it fits:** real GPS plus speed every second, the same routes travelled many times (needed for a crowd map), and real metro tunnels where the signal and GPS are lost.

**Used for testing:** the 6 routes with at least 5 trips, giving **78 trips, 19 hours, 68,236 one-second measurements**.

## 6. How the evaluation works

**There is no machine-learning model and no training.** The predictor is a transparent algorithm (map lookup plus a smoothed trend line).

**Leave-one-out testing:**
1. Pick one trip.
2. Build the weak-spot map from **all other trips** on that route. The tested trip is never in its own map.
3. Replay the trip second by second. The app sees only what a phone would see live, including estimating its position in tunnels where GPS is lost.
4. Compare every warning with what really happened next.
5. Run the same trip through all three apps and score them.
6. Repeat for all 78 trips.

**Definitions used:**
- **Outage:** signal unusable (under 100 kbps) for at least 5 seconds in a row
- **Recall:** outages warned at least 3 s ahead
- **Precision:** alerts followed by a real outage within 30 s
- Warnings less than 10 s apart count as one alert

**Why not a single "accuracy %":** the signal is fine about 95% of the time, so an app that always says "no problem" would score about 95% accuracy while being useless. Recall, precision and false alerts per hour are the honest measures.

## 7. Final results

### Real data: prediction quality (75 outages in 78 trips)
| Approach | Recall | Precision | F1 | False alerts / hour | Median warning |
|---|---:|---:|---:|---:|---:|
| Normal (reactive) app | 0% | — | — | 0 | — |
| Trend signal only | 8% | 2.2% | 0.03 | 64 | — |
| Map only | 21.3% | 9.0% | 0.13 | 5.1 | 10 s |
| Map + trend, every warning (raw) | 24% | 2.1% | 0.04 | 64 | — |
| **WebPulse user alerts** | **21.3%** (16 of 75) | **9.0%** | **0.13** | **5.1** | **10 s** |

**Why alerts equal "map only":** user alerts come only from the map. The trend signal adds a little recall (24%) but costs about 60 extra false alarms per hour, so it is used only for silent, cheap savings. (An earlier version let an early trend signal hide a valid map warning, which gave 18.7%. That flaw was fixed.)

**Warning-time spread** (16 alerted outages):

| Warning time | 3–5 s | 5–10 s | 10–20 s | 20–30 s | 30–60 s |
|---|---:|---:|---:|---:|---:|
| Outages | 6 | 2 | 3 | 1 | 4 |

Median 10 s; the middle half of warnings came 3–25 s early.

**In one line:** it warns of about **1 in 5** real outages (21%), about **10 seconds** early, with about **5 false alerts per hour**. With only 75 outages, the true recall could be roughly 14–32%.

**Is the alert label honest?** When the alert said a spot was bad on 20–40% / 40–60% / 60–80% / 80–100% of past trips, trouble actually followed 46% / 81% / 71% / 95% (based on 2,505 / 316 / 643 / 56 warning-seconds) of the time.
This is a **sanity check, not proof of calibrated probabilities**: the groups are very different in size, neighbouring seconds are related, and the 40–60% and 60–80% groups are out of order. What it does show: in every group trouble followed at least as often as the label said, so the label tends to **understate** the risk.

**Sensitivity trade-off** (alert if a spot was bad on at least X% of past visits):

| Setting | Recall | Precision | F1 | False alerts / hour |
|---|---:|---:|---:|---:|
| 10% | 45.3% | 3.7% | 0.07 | 17.7 |
| 15% | 33.3% | 5.5% | 0.09 | 11.0 |
| 20% | 28.0% | 8.9% | 0.14 | 8.0 |
| **25% (default)** | **21.3%** | **9.0%** | **0.13** | **5.1** |
| 35% | 9.3% | 7.9% | 0.09 | 3.8 |
| 50% | 8.0% | 8.5% | 0.08 | 2.5 |

25% was kept as the default to hold false alerts near 5 per hour. Because every setting was measured on the same data, the differences are indicative, not final.

### Real data: what changes for the user (78 trips, average per trip)
| Metric | Normal app | Offline-first, no prediction | WebPulse | Prediction adds |
|---|---:|---:|---:|---:|
| Caption gap, deaf user (simulated captions) | 35.3 s | 35.1 s | **9.4 s** | **−73%** |
| Failed network requests | 36.3 | 30.6 | **19.2** | **−37%** |
| Data uploaded | 13.6 MB | 12.8 MB | **11.2 MB** | −13% |
| Time stuck waiting | 17.3 s | 11.2 s | **10.8 s** | −4% |
| Location points lost | 13.2 | 0 | **0** | — |

### Simulated demo route (10 seeded trips)
| Metric per trip | Normal app | Offline-first, no prediction | WebPulse |
|---|---:|---:|---:|
| Errors shown to rider | 5.0 | 2.0 | **0** |
| Customers charged twice | 2.0 | 0 | **0** |
| Lost actions | 1.0 | 0 | **0** |
| Time stuck waiting | 70.9 s | 22.2 s | **16.0 s** |
| Caption gap (simulated) | 57.2 s | 55.6 s | **0 s** |
| Data uploaded | 5.0 MB | 3.1 MB | **1.5 MB** |
| Failed requests | 69.0 | 54.9 | **23.1** |

### What the results mean
- **No lost work and no double charges come from good offline engineering.** The strong baseline also achieves them.
- **Prediction's own value** is preparing *before* the drop: captions keep running, fewer requests fail, and less data is used.
- **Prediction on old 3G data is modest.** It is an extra layer; the safety layer protects the app whenever prediction misses.

## 8. Improvements after an external review

A separate analysis (PDF) reviewed the concept. Its main points were checked against the code and acted on:

| Review point | What was done |
|---|---|
| The comparison app is too weak | Added the **strong offline-first baseline** without prediction |
| Metrics are incomplete | Added **precision, recall, F1, false alerts per hour, warning-time spread, calibration** |
| Don't claim "% confidence" without proof | Replaced with the spot's **real track record**, and checked it |
| Is it AI or a heuristic? | Stated clearly: a **transparent algorithm**, not machine learning |
| Payment safety must be server-side | Confirmed keys are enforced **on the server**; added tests for simultaneous duplicates |
| Prove the toolkit is reusable | Built the **separate Field Notes app** using the 8 KB bundle |
| Label simulated parts | Captions marked **"simulated"** everywhere |
| Measure probe cost | **Measured about 1.5 MB per hour**; probes slow down in background tabs |
| Don't say "exactly once" | Reworded to "charged once, confirmed by the server" |

**Final refinement pass (after the review):**
- Fixed a forecaster flaw: an early, noisy trend signal could hide a valid map warning from the user. User alerts went from 18.7% to 21.3% recall at the same precision.
- A trend-only signal could still start the 30 MB on-device model download; now only real map-backed alerts can. This made the design consistent ("trend = cheap, silent savings only"), and the honest effect was a smaller caption benefit on real trips (−73% instead of −87%).
- If the backend fails or is unreachable, the simulated apps now treat it as a failed request instead of crashing.
- Clearer wording on the Results, Demo and Live pages: calibration caveats, sensitivity choice, and the in-memory server limitation.

**What the review work uncovered and fixed:**
- The trend signal gave **about 64 false alarms per hour** on real data, which led to the tiered design (only map-backed warnings become user alerts).
- WebPulse was **holding payments back** before dead zones, making riders wait longer than the baseline. Fixed: it now warns and sends, relying on safe server verification.
- Two **real bugs** found by new tests and fixed: the toolkit silently dropped server-refused requests, and two probes finishing in the same millisecond were counted as one.

**Not done (outside the web-dev scope or time):** a trained ML model, a database for payments, IndexedDB with multi-tab locking, privacy controls for the crowd map, and recording Indian network data.

## 9. Quality and testing

| Check | Result |
|---|---|
| Automated tests (Vitest) | **37 passing** |
| TypeScript type check | Clean |
| Production build | Passes |
| Lighthouse (mobile mode, all pages) | **100 Accessibility · 100 Best Practices · 100 SEO** |
| Offline test | Verified in headless Edge: pages open with the network switched off |
| Live mode test | Delivery saved offline → synced once (×1 on the server) |
| Example app test | Note saved offline → synced once (×1 on the server) |
| Reproducibility | `npm run bench` and `npm run evaluate` regenerate every number |

**What the 37 tests cover:** forecast layers (map, trend, debounce, tiered alerts, recovery), download budget, lever decisions, server duplicate protection, simultaneous duplicate payments, lost-reply and never-reached payments, the toolkit's offline queue (offline → reload → sync with the same key, unknown outcomes, server refusals), a full trip, map learning, and the dataset reader.

## 10. Technology used

| Technology | Used for |
|---|---|
| **Next.js 16 + React 19** | Website pages and backend API in one project |
| **TypeScript** | All code, with type checking |
| **Tailwind CSS** | Styling |
| **Node.js API routes** | Backend: records deliveries, payments and notes once per key |
| **Service Worker** | Offline support (pages open without internet) |
| **Browser localStorage** | Keeps queued actions on the device |
| **Page Visibility & Resource Timing APIs** | Slows probes in background tabs; measures probe cost |
| **SVG** | Route maps and charts (no chart library) |
| **esbuild** | Packs the toolkit into one 8 KB file |
| **Vitest** | Automated tests |
| **tsx** | Runs the benchmark and evaluation scripts |
| **Lighthouse** | Accessibility and quality audit |
| **Docker** | Container setup for cloud deployment |

## 11. Project structure

```
webpulse/
├── README.md                    Technical overview for GitHub
├── PROJECT-REPORT.md            This report
├── WebPulse-Work-Summary.md     Short shareable summary (no code details)
├── data/hsdpa/                  86 real trip logs + citation
├── docs/screenshots/            Screenshots of all pages
├── public/
│   ├── sw.js                    Service Worker (offline)
│   ├── sdk/webpulse.js          The 8 KB toolkit bundle
│   └── examples/notes.html      Separate example app
├── sdk-entry/browser.ts         Entry point for the bundle
├── scripts/
│   ├── bench.ts                 Simulated benchmark
│   ├── evaluate-dataset.ts      Real-data evaluation
│   ├── analyze-dataset.ts       Dataset statistics
│   └── debug-log.ts             Prints one trip's event log
├── src/
│   ├── app/                     Pages: home, demo, results, live, API routes
│   ├── components/              Demo, maps, results explorer, live mode
│   ├── data/dataset-results.json  Generated results shown on /results
│   ├── engine/                  Core logic (no UI)
│   │   ├── world.ts             Route, dead zones, crowd map
│   │   ├── network.ts           Simulated mobile network
│   │   ├── clock.ts             Simulated time
│   │   ├── server.ts            Backend logic with duplicate protection
│   │   ├── clients.ts           Normal app, baseline, WebPulse app
│   │   ├── simulation.ts        Runs the trip and keeps score
│   │   ├── pulse/forecast.ts    The prediction algorithm
│   │   ├── pulse/policy.ts      The 7 levers and download budget
│   │   └── dataset/             Real-trip reader and replay
│   ├── lib/httpTransport.ts     Connects the demo to the backend
│   └── sdk/pulse.ts             The browser toolkit
├── tests/                       37 automated tests
├── Dockerfile                   Cloud deployment
└── package.json                 Commands and dependencies
```

## 12. How to run everything

Open a terminal in `Desktop\specto\webpulse`.

| Command | What it does |
|---|---|
| `npm install` | Installs dependencies (first time only) |
| `npm run dev` | Starts the site at http://localhost:3000 |
| `npm run build` then `npm start` | Production mode (offline support works only here) |
| `npm test` | Runs the 37 tests |
| `npm run bench -- 20` | Simulated benchmark over 20 trips |
| `npm run evaluate` | Re-runs the real-data evaluation and updates the Results page |
| `npm run build:sdk` | Rebuilds the 8 KB toolkit file |

## 13. Honest limits

- The `/demo` network is **simulated**, as the problem statement asks ("simulated network degradation"). Real behaviour is on `/results` and `/live`.
- Payments use a **mock gateway**; no real money moves.
- On-device captions are **simulated** (model download time and processing time), not real speech recognition.
- The real dataset is **3G data from 2010–11 in Norway**: a historical proof of concept, not proof of performance on today's Indian 4G/5G.
- Only **75 outages** were in the test data, so the 21.3% recall could really be anywhere from about 14% to 32%.
- Server records are **in memory**: a server restart clears them, and no test covers restarts. Payments use a **mock gateway**, not a production payment system.
- The sensitivity setting was chosen on the same data it was tested on, which can make results look slightly better than on new data.
- The full-app replay uses the real *timing and location* of signal drops, but delay and speed come from the network model.
- Server storage is **in memory** (a production version needs a database with a uniqueness rule).
- The offline queue uses localStorage; IndexedDB with multi-tab locking would be the production choice. No Background Sync yet.
- **Prior work:** the dataset's own authors used location-based bandwidth lookup for video streaming (2012). WebPulse applies the idea to whole app workflows and credits that work.

## 14. Prepared answers for judges

**"How is this different from an offline-first PWA?"**
An offline-first app only reacts once the network is gone. WebPulse also prepares *before* the drop. Against a strong offline-first baseline on 78 real trips, prediction cut caption gaps by 73% and failed requests by 37%.

**"Why is prediction only about 21%?"**
On old, noisy 3G data, many outages don't happen at fixed places. We measured it honestly, kept only reliable map-based alerts (about 5 false alerts per hour), and the safety layer protects the app whenever prediction misses.

**"Is this AI or machine learning?"**
No. It's a transparent algorithm: a weak-spot map built from past trips, plus a smoothed trend line. Every step can be explained and tested.

**"How do you stop double payments?"**
Every payment carries a unique key that the server enforces. If the reply is lost, the app checks the status with the server and never sends a new payment. Tested with 5 simultaneous duplicate requests: 1 charge.

**"What if the prediction is wrong?"**
A false alert costs a little extra downloading. A missed outage is caught by the reactive safety layer: queue, same-key retries, status checks.

**"Does it work in India?"**
Not proven yet. The real data is Norwegian 3G. Recording Indian commute data with consent is the next step.

**"Is the SDK really reusable?"**
Yes: `/examples/notes.html` is a separate plain-HTML app that loads only the 8 KB file and gets the same protected writes.

## 15. Timeline of work

| Stage | Work done |
|---|---|
| Topic analysis | Compared all 5 topics; researched existing tools, market and prior work; studied SpectoV's products and job description |
| Topic choice | Picked Topic 4 for uniqueness, real-world impact and web-dev fit |
| Idea refinement | Added payment safety ("unknown" state), assistive captions, and the location-based forecast |
| First build | Simulation engine, network model, backend, normal vs. WebPulse apps, demo page, benchmark |
| Real data | Found, checked and downloaded the public dataset; built leave-one-out evaluation and the Results page |
| Polish | Removed template files, added the first tests |
| Extended build | Browser toolkit, Live mode, Service Worker offline support, Lighthouse 100, README diagram and screenshots |
| External review | Strong baseline, full metrics, calibration, tiered alerts, wording fixes, probe cost, separate example app, payment and toolkit tests, two bug fixes |
| Documentation | README, shareable summary, this report |

## 16. What is left

1. **GitHub:** create the repository and push the code (you sign in)
2. **CI:** automatic test runs with a green badge
3. **Deploy online:** a live link on Vercel or Azure (you sign in)
4. **Demo video:** about 3 minutes
5. **Slides:** 5–6
6. **Code walkthrough:** understand every part for the interview
7. **Submit** and check every link in a private browser window

