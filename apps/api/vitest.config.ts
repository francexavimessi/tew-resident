import { defineProject } from 'vitest/config';

// Unit tests live next to the source and never touch a database. Integration tests against
// Postgres (apps/api/test/) are the `api-integration` project in vitest.integration.config.ts.
export default defineProject({
  test: {
    name: 'api',
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
});
