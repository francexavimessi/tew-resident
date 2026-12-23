import { defineConfig } from 'drizzle-kit';

// `pnpm db:generate` writes a SQL migration for schema changes into drizzle/. It needs no database.
// Migrations are applied by our own CLI (`pnpm db:migrate`, src/cli/migrate.ts), not drizzle-kit.
// Hand-written SQL (views): `pnpm db:generate --custom --name <name>`, then fill in the empty file.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema/index.ts',
  out: './drizzle',
  strict: true,
  verbose: true,
});
