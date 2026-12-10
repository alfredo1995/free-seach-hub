/**
 * Vitest config for real integration tests.
 * Run with: npx vitest run --config vitest.integration.config.ts
 *
 * Requires environment variables for API-key providers:
 *   BRAVE_API_KEY, TAVILY_API_KEY, EXA_API_KEY, JINA_API_KEY
 */
import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  root: __dirname,
  tsconfig: false,
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/integration/**/*.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 10_000,
    // Sequential to avoid hammering APIs
    pool: 'forks',
    poolOptions: { forks: { singleFork: true } },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
});
