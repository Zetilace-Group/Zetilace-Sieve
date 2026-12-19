import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

const fromRoot = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@zetilace/sieve-graph/schema": fromRoot("./packages/graph/src/schema/index.ts"),
      "@zetilace/sieve-graph": fromRoot("./packages/graph/src/index.ts"),
      "@zetilace/sieve-analyzer": fromRoot("./packages/analyzer/src/index.ts"),
      "@zetilace/sieve-intel": fromRoot("./packages/intel/src/index.ts"),
      "@zetilace/sieve-reachability": fromRoot("./packages/reachability/src/index.ts"),
      "@zetilace/sieve-impact": fromRoot("./packages/impact/src/index.ts"),
      "@zetilace/sieve-reporter": fromRoot("./packages/reporter/src/index.ts"),
      "@zetilace/sieve-mcp": fromRoot("./packages/mcp/src/index.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["packages/*/src/**/*.test.ts", "packages/*/test/**/*.test.ts"],
    passWithNoTests: false,
  },
});
