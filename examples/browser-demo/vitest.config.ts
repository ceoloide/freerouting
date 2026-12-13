import { defineConfig } from 'vitest/config';

// Unit tests only; the end-to-end test is run by Playwright (npm run test:e2e).
export default defineConfig({
  test: {
    include: ['server/**/*.test.ts', 'src/**/*.test.ts'],
    environment: 'node',
  },
});
