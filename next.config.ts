import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // Don't let `next dev` write AI-agent instruction files (AGENTS.md) into the project.
  agentRules: false,
  experimental: { agentUpgrade: false },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
