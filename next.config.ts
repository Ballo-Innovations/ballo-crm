import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Self-contained server bundle for the Docker image (see Dockerfile, `runner` target).
  output: "standalone",
  // @react-pdf/renderer (contract PDFs, E7-03) uses pdfkit, which loads its standard fonts
  // (Helvetica) with a run-time require of its own `js/standard-fonts` folder. Bundled into the
  // server chunk that path is gone, so Node loads the package from node_modules instead; and
  // file tracing cannot follow that require, so the font folder is listed for the standalone
  // build explicitly. Without both, every contract PDF fails in the built app.
  serverExternalPackages: ["@react-pdf/renderer"],
  outputFileTracingIncludes: {
    "/**": ["./node_modules/.pnpm/pdfkit@*/node_modules/pdfkit/js/standard-fonts/**/*"],
  },
  // Lets pages call forbidden() for a real 403 (role checks, E0-05).
  experimental: { authInterrupts: true },
  // Old module URLs from before the nav followed the design system.
  async redirects() {
    return [
      { source: "/abm", destination: "/accounts?tab=abm", permanent: true },
      { source: "/vsi", destination: "/forecast", permanent: true },
      { source: "/insights", destination: "/intelligence", permanent: true },
      { source: "/admin", destination: "/settings", permanent: true },
    ];
  },
  // The ABM tab (E3-03) is served by src/app/(app)/(abm)/accounts/abm, outside the accounts
  // segment's loading.tsx: a streamed page cannot change its status, so forbidden() would
  // answer 200 instead of 403.
  async rewrites() {
    return {
      beforeFiles: [
        {
          source: "/accounts",
          has: [{ type: "query", key: "tab", value: "abm" }],
          destination: "/accounts/abm",
        },
      ],
      afterFiles: [],
      fallback: [],
    };
  },
};

export default nextConfig;
