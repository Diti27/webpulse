// Entry point for the standalone browser bundle: exposes window.WebPulse for any website.
//   <script src="/sdk/webpulse.js"></script>
//   const pulse = WebPulse.createPulse(); pulse.start();
export { createPulse, Pulse } from "../src/sdk/pulse";
export { describeEvidence, isAlert } from "../src/engine/pulse/forecast";
