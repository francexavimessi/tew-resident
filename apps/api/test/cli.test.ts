import { spawn } from 'node:child_process';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { floors } from '../src/db/schema';
import { useTestDb } from './db';

const t = useTestDb();
const API_DIR = path.resolve(import.meta.dirname, '..');

/** Runs `cli <args>` in its own process, as the containers do with the bundle. */
function cli(args: string[], env: Record<string, string> = {}) {
  return new Promise<{ code: number | null; output: string }>((resolve, reject) => {
    const child = spawn(path.join(API_DIR, 'node_modules/.bin/tsx'), ['src/cli.ts', ...args], {
      cwd: API_DIR,
      env: { PATH: process.env.PATH, ...env },
    });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', (chunk: Buffer) => (output += chunk.toString()));
    }
    child.on('error', reject).on('close', (code) => resolve({ code, output }));
  });
}

describe('cli', () => {
  it('names its commands and exits 2 for one that does not exist', async () => {
    const { code, output } = await cli(['migrat']);
    expect(output).toMatch(/Commands: .*\bmigrate\b.*\bseed\b/);
    expect(code).toBe(2);
  });

  it('migrate exits 0 on an up-to-date database, and 1 without one', async () => {
    const done = await cli(['migrate'], { DATABASE_URL: t.url });
    expect(done.output).toContain('database already up to date');
    expect(done.code).toBe(0);
    const missing = await cli(['migrate']);
    expect(missing.output).toContain('DATABASE_URL');
    expect(missing.code).toBe(1);
  });

  it('seed --if-empty leaves a database with a dorm as it is and exits 0', async () => {
    await t.db.insert(floors).values({ number: 1, label: 'ชั้น 1' });
    const { code, output } = await cli(
      ['seed', '--config', 'seed/dorm.example.json', '--if-empty'],
      { DATABASE_URL: t.url },
    );
    expect(output).toContain('nothing seeded');
    expect(code).toBe(0);
    expect(await t.db.$count(floors)).toBe(1);
  });

  it('seed exits 1 without a config and on a database that has a dorm', async () => {
    expect((await cli(['seed'], { DATABASE_URL: t.url })).code).toBe(1);
    await t.db.insert(floors).values({ number: 1, label: 'ชั้น 1' });
    const { code, output } = await cli(['seed', '--config', 'seed/dorm.example.json'], {
      DATABASE_URL: t.url,
    });
    expect(output).toContain('already has a dorm');
    expect(code).toBe(1);
  });
});
