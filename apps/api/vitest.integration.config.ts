import { defineProject } from 'vitest/config';

// Integration tests against a real Postgres (apps/api/test/). The global setup migrates a template
// database once per run; each Vitest worker copies it into its own database (see test/db.ts).
// Unit tests (src/**/*.test.ts, project `api`) stay database-free.
export default defineProject({
  test: {
    name: 'api-integration',
    include: ['test/**/*.test.ts'],
    environment: 'node',
    globalSetup: ['test/global-setup.ts'],
    // Many tests encode pictures (CPU-bound, seconds each) or seed a dorm; a busy machine needs room.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
