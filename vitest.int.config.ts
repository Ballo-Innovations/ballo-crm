import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/**
 * Integration tests: `*.int.test.ts`, server actions and queries against a real Postgres
 * (`DATABASE_URL`). Run `docker compose up -d db` and `pnpm db:deploy` first.
 */
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // `server-only` throws outside a React Server Components build; these tests are server code.
      "server-only": fileURLToPath(new URL("./node_modules/server-only/empty.js", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.int.test.ts"],
    passWithNoTests: true,
    // One database is shared by every file, so files must not run at the same time.
    fileParallelism: false,
    // Real queries on a shared host: a busy moment can take one test past the 5 second default.
    testTimeout: 20_000,
    // Setup and cleanup create and remove a whole organisation; the same busy moment applies.
    hookTimeout: 60_000,
  },
});
