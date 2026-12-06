import type { Metadata } from "next";
import Demo from "@/components/Demo";

export const metadata: Metadata = {
  title: "Live demo — WebPulse",
};

export default function DemoPage() {
  return <Demo />;
}
