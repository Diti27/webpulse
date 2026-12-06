import type { Metadata } from "next";
import "./globals.css";
import ServiceWorker from "@/components/ServiceWorker";

export const metadata: Metadata = {
  title: "WebPulse — a forecast for your internet",
  description:
    "WebPulse predicts network drops before they happen and restructures the app: prefetching, safe queues, adaptive sync, compression and on-device processing.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full bg-slate-950 text-slate-100">
        {children}
        <ServiceWorker />
      </body>
    </html>
  );
}
