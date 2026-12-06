# WebPulse: Project Work Summary

**Hackathon:** SpectoV National Hackathon, Web Development track
**Problem statement:** SNH-WD-04, *WebPulse: Predictive Network-Aware Application*
**Status:** working application complete; submission package (repository, deployment, video, slides) in progress
**Date:** December 2026

---

## 1. The problem in one line
Web apps react *after* the network fails, so users get frozen screens, lost work, and payments that show "failed" even though money was taken. The challenge was to build an app that **predicts network degradation before it happens** and restructures itself in advance.

## 2. The idea
**"Don't wait for the network to fail. Prepare the application before it does."** Predict · Protect · Recover.

Network drops look random, but for people on the move many of them aren't. Basements, tunnels, flyovers and lifts are *places*. The app combines:
1. **Live measurements:** small timed network checks that work in every browser
2. **Trend:** is the signal falling fast right now? (used only for quiet, low-cost adjustments)
3. **Crowd-sourced coverage map:** known weak spots ahead, using position, speed and direction (used for user alerts)

Alerts show the spot's **real track record** (for example *"unusable on 41% of past trips here"*), not an unverified confidence percentage.

## 3. What was built

### Five parts
| Part | Purpose |
|---|---|
| **Home** | Explains the idea |
| **Simulated demo** | A delivery rider's trip through dead zones, run through three apps on the same network: a normal app, a strong offline-first app without prediction, and WebPulse |
| **Results on real-world data** | Evaluation on 78 real recorded trips from a public research dataset |
| **Live mode** | Works on the viewer's *real* internet connection; protects actions when going offline |
| **Separate example app** | A tiny plain-HTML "Field Notes" app that uses the WebPulse toolkit as an 8 KB script file, proving it is reusable outside the main project |

### All seven adaptations required by the problem statement
| Requirement | What the app does before a predicted drop |
|---|---|
| Resource loading | Downloads the most valuable data that fits a calculated "download budget" |
| API calls | Priority queue (critical / normal / can-wait) |
| Synchronisation frequency | Syncs less often and in batches, then pauses while offline |
| Media quality | Steps down from full to lite to text-only |
| Data compression | Compresses outgoing data |
| Caching | Pre-caches what the user will need next |
| Computation location | Moves live captions for a deaf user from the cloud to the device before a tunnel (simulated in this prototype) |

### Safety features
- **Never applied twice:** every action carries a unique key, enforced **on the server**; tested with simultaneous duplicate requests.
- **Safe payments:** if the reply is lost mid-payment, the app shows *"verifying"* (never "failed"), checks the real status with the server after reconnecting, and never charges twice. This uses a mock payment gateway.
- **Nothing lost offline:** actions are stored on the device, survive a page reload, and sync automatically.
- **Real offline support:** the website itself opens with no network at all.

## 4. Results

### Simulated trip (averaged over 10 seeded runs)
| Metric per trip | Normal app | Offline-first, no prediction | WebPulse |
|---|---:|---:|---:|
| Errors shown to the user | 5 | 2 | **0** |
| Customers charged twice | 2 | 0 | **0** |
| Caption gap for a deaf user (simulated captions) | 57 s | 56 s | **0 s** |
| Time the user was stuck waiting | 71 s | 22 s | **16 s** |
| Data uploaded | 5.0 MB | 3.1 MB | **1.5 MB** |

### Real-world data
- **Dataset:** *Commute Path Bandwidth Traces from 3G Networks*, Riiser et al., ACM MMSys 2013 (public research dataset, Oslo, 2010–11). A **historical proof of concept**, not proof of performance on today's Indian 4G/5G networks.
- **Scale:** 78 trips, 6 routes, about 19 hours, 68,000 one-second measurements with GPS.
- **Method:** leave-one-out testing, so each trip was tested against a map built only from the *other* trips.

| Metric per real trip | Offline-first, no prediction | WebPulse | Prediction adds |
|---|---:|---:|---:|
| Caption gap (simulated captions) | 35.1 s | **9.4 s** | −73% |
| Failed network requests | 30.6 | **19.2** | −37% |
| Data uploaded | 12.8 MB | **11.2 MB** | −13% |

**Prediction quality on real outages** (unusable for at least 5 s):
| Measure | Value |
|---|---:|
| Outages alerted in advance (recall) | 21.3%, 16 of 75 (a normal app: 0%) |
| F1 score | 0.13 |
| Alerts followed by a real outage (precision) | 9% |
| False alerts per hour | about 5 |
| Median warning time | 10 s |

Prediction on this old, noisy 3G data is **modest**, and this is reported openly. The design therefore uses a **tiered response**: only map-backed warnings become user alerts, while the noisier trend signal only triggers cheap, invisible savings. Most of the reliability comes from the protection layer, which works even when prediction misses.

## 5. Engineering quality
- **37 automated tests** covering the forecast, download budget, duplicate protection (including simultaneous requests), payment safety, the toolkit's offline queue, a full trip, and the dataset reader. All pass.
- **Google Lighthouse:** 100 Accessibility, 100 Best Practices and 100 SEO on all pages (mobile mode).
- **Reproducible:** every number can be regenerated with one command, from the benchmark or from the raw dataset.
- **Measured cost:** live network checks use about 1.5 MB per hour, and much less when the tab is in the background.
- **Production build** passes; a container setup for cloud deployment is included.

## 6. Technology
Next.js, React, TypeScript, Tailwind CSS, Node.js (API routes), Service Worker (offline), browser local storage, esbuild (8 KB toolkit bundle), Vitest (tests), Docker (deployment), Lighthouse (quality audit).

## 7. Honest limits
- The main demo's network is **simulated**, as the problem statement asks. Real behaviour is shown on the Results and Live pages.
- Payments use a **mock gateway**, and on-device captions are **simulated**.
- The real dataset is **3G data from 2010–11 in Norway**, not current Indian networks.
- The predictor is a transparent **algorithm** (map lookup plus a smoothed trend line), not a trained machine-learning model.
- Server storage is in memory in this prototype; production would need a database with a uniqueness constraint.
- Prior work: the dataset's authors used location-based bandwidth lookup for video streaming (2012). This project applies the idea to whole application workflows and credits that work.

## 8. Work process
Work included:
- Analysing the problem statements and the organiser's domain
- Researching prior work
- Choosing and verifying a real public dataset
- Building and testing the application
- Adding a strong baseline and full accuracy metrics after an external review
- Auditing accessibility and quality

## 9. Next steps
1. Publish the code repository with automatic test runs
2. Deploy online
3. Record a 3-minute demo video and prepare slides
4. Future: record Indian commute data with consent, add real on-device speech recognition, move the offline queue to IndexedDB, and add a database for payments
