import { defineConfig } from 'vitest/config';

// Replaces the `vitest.workspace.ts` file named in the plan: Vitest 4 removed workspace files,
// and multi-package runs are now configured with `test.projects`.
// Each package keeps its own vitest.config.ts with a project name. The API's integration tests
// are a second project in their own config file, so `--project api` stays database-free.
export default defineConfig({
  test: {
    projects: ['packages/*', 'apps/*', 'apps/api/vitest.integration.config.ts'],
  },
});
