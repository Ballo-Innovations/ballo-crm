import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Self-contained server bundle for the Docker image (see Dockerfile, `runner` target).
  output: "standalone",
  // The Docker image build (Dockerfile sets SKIP_BUILD_CHECKS=1) skips the type-check and lint
  // that pnpm verify already ran on the commit: they are most of next build's memory, and the
  // host ran out of it. Local and verify builds still check.
  typescript: { ignoreBuildErrors: process.env.SKIP_BUILD_CHECKS === "1" },
  eslint: { ignoreDuringBuilds: process.env.SKIP_BUILD_CHECKS === "1" },
  // Contract PDFs (E7-03): @react-pdf/renderer breaks when bundled into the server build, so
  // Node loads it from node_modules instead. pdfjs-dist (lead engine PDF text, E13-07) loads its
  // worker module at run time, which bundling breaks too.
  serverExternalPackages: ["@react-pdf/renderer", "pdfjs-dist"],
  // pdfkit loads its standard fonts (Helvetica) with a require the tracer cannot follow, so the
  // standalone build would ship without them.
  outputFileTracingIncludes: {
    "/**": ["./node_modules/.pnpm/pdfkit@*/node_modules/pdfkit/js/standard-fonts/**"],
  },
  experimental: {
    // Lets pages call forbidden() for a real 403 (role checks, E0-05).
    authInterrupts: true,
    // Record files (E15-06) are up to 10 MB; the middleware buffers the body, so it must hold
    // a 10 MB file plus the multipart envelope, or the upload arrives cut short.
    middlewareClientMaxBodySize: "12mb",
    // E21-09: a voice note of up to 8 MB reaches its server action as base64 (about 11 MB).
    serverActions: { bodySizeLimit: "12mb" },
  },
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
