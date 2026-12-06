import type { Metadata } from "next";
import LiveMode from "@/components/LiveMode";

export const metadata: Metadata = {
  title: "Live mode — WebPulse on your real network",
};

export default function LivePage() {
  return <LiveMode />;
}
