import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    setupFiles: ["tests/setup.ts"],
    testTimeout: 120_000,
    hookTimeout: 120_000,
    // Crypto-heavy suites (RSA-3072 generation, PBKDF2 600k iterations) are
    // CPU bound; run them in-band so results are deterministic.
    fileParallelism: false,
  },
});
