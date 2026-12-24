import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { findMigrationsFolder, MIGRATIONS_FOLDER } from './migrate';

describe('findMigrationsFolder', () => {
  let app: string;
  beforeEach(async () => {
    app = await mkdtemp(path.join(tmpdir(), 'tew-migrations-'));
    await mkdir(path.join(app, 'drizzle'));
  });
  afterEach(() => rm(app, { recursive: true, force: true }));

  it.each(['src/db/migrate.ts', 'dist/cli.js'])('finds drizzle/ from %s', (file) => {
    const moduleUrl = pathToFileURL(path.join(app, file)).href;
    expect(findMigrationsFolder(moduleUrl)).toBe(path.join(app, 'drizzle'));
  });

  it('finds the migrations of this repo', () => {
    expect(existsSync(path.join(MIGRATIONS_FOLDER, 'meta/_journal.json'))).toBe(true);
  });
});
