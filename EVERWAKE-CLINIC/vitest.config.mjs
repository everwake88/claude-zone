import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": new URL("./src", import.meta.url).pathname,
      // Next's marker package throws outside a server bundle; tests run in Node.
      "server-only": new URL("./src/test/empty.ts", import.meta.url).pathname,
    },
  },
  test: { include: ["src/**/*.test.ts"] },
});
