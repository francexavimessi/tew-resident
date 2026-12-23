import { spawn } from 'node:child_process';
import path from 'node:path';
import { PassThrough } from 'node:stream';

import { describe, expect, it } from 'vitest';

import { adminCreate } from '../src/cli/admin-create';
import { users } from '../src/db/schema';
import { verifyPassword } from '../src/modules/auth/password';
import { useTestDb } from './db';
import { createUser } from './factories';

const t = useTestDb();

const API_DIR = path.resolve(import.meta.dirname, '..');
const PASSWORD = 'cli-sentinel-password';

/** Runs the real command in its own process, as `pnpm admin:create` does. */
function runProcess(args: string[], stdin: string) {
  return new Promise<{ code: number | null; output: string }>((resolve, reject) => {
    const child = spawn(
      path.join(API_DIR, 'node_modules/.bin/tsx'),
      ['src/cli.ts', 'admin-create', ...args],
      { cwd: API_DIR, env: { PATH: process.env.PATH, DATABASE_URL: t.url } },
    );
    let output = '';
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', (chunk: Buffer) => (output += chunk.toString()));
    }
    child.on('error', reject).on('close', (code) => resolve({ code, output }));
    child.stdin.on('error', () => undefined).end(stdin);
  });
}

/** Runs the command on a pretend terminal and types an answer whenever it asks something. */
async function runTerminal(answers: string[], args: string[] = []) {
  const rawModes: boolean[] = [];
  const stdin = Object.assign(new PassThrough(), {
    isTTY: true,
    setRawMode: (mode: boolean) => void rawModes.push(mode),
  });
  const output = Object.assign(new PassThrough(), { isTTY: true, columns: 80 });
  let screen = '';
  let typed = 0;
  output.on('data', (chunk: Buffer) => {
    const text = chunk.toString();
    screen += text;
    const answer = answers[typed];
    if (text.includes(': ') && answer !== undefined) {
      typed += 1;
      setImmediate(() => stdin.write(answer));
    }
  });
  const code = await adminCreate(args, { stdin, output, env: { DATABASE_URL: t.url } });
  return { code, screen, rawModes };
}

const admins = () => t.db.select().from(users);

describe('admin-create in its own process', () => {
  it('creates one active ADMIN from piped input, without repeating the password or email', async () => {
    const { code, output } = await runProcess(
      ['--email', ' Owner@Example.TEST ', '--name', 'เจ้าของหอ'],
      `${PASSWORD}\n`,
    );
    expect(output).not.toMatch(/cli-sentinel|owner@example/i);
    expect(code).toBe(0);
    const [admin, ...others] = await admins();
    expect(others).toEqual([]);
    expect(admin).toMatchObject({
      email: 'owner@example.test',
      fullName: 'เจ้าของหอ',
      role: 'ADMIN',
      isActive: true,
      mustChangePassword: false,
    });
    expect(admin?.passwordHash).toMatch(/^\$argon2id\$/);
    expect(await verifyPassword(admin?.passwordHash ?? null, PASSWORD)).toBe(true);
  });

  it('a password under 12 characters → exit 1 and no account', async () => {
    const { code, output } = await runProcess(['--email', 'a@example.test'], '12345678901\n');
    expect(code).toBe(1);
    expect(output).toContain('12');
    expect(output).not.toContain('12345678901');
    expect(await admins()).toEqual([]);
  });

  it.each([[['--password', PASSWORD]], [[`--password=${PASSWORD}`]], [[PASSWORD]]])(
    'never takes the password as an argument, nor repeats it: case %#',
    async (extra) => {
      const { code, output } = await runProcess(['--email', 'a@example.test', ...extra], '');
      expect(code).toBe(1);
      expect(output).not.toContain(PASSWORD);
      expect(await admins()).toEqual([]);
    },
  );
});

describe('admin-create on a terminal', () => {
  it('asks for everything and never shows the password', async () => {
    const { code, screen, rawModes } = await runTerminal([
      'owner@example.test\r',
      '\r',
      // A typing mistake, corrected with backspace.
      `${PASSWORD}x\x7f\r`,
      `${PASSWORD}\r`,
    ]);
    expect(screen).not.toContain('cli-');
    expect(screen).not.toContain('*');
    expect(code).toBe(0);
    // The terminal echoes nothing by itself while the command runs, and is put back afterwards.
    expect(rawModes[0]).toBe(true);
    expect(rawModes.at(-1)).toBe(false);
    const [admin] = await admins();
    expect(admin?.fullName).not.toBe('');
    expect(await verifyPassword(admin?.passwordHash ?? null, PASSWORD)).toBe(true);
  });

  it.each([
    [
      'the two passwords differ',
      ['a@example.test\r', '\r', `${PASSWORD}\r`, 'other-password\r'],
      1,
    ],
    ['the email is not usable', ['not an email\r'], 1],
    ['Ctrl+C at the password', ['a@example.test\r', '\r', 'cli-\x03'], 130],
  ])('creates nothing when %s', async (_case, answers, expected) => {
    const { code, rawModes } = await runTerminal(answers);
    expect(code).toBe(expected);
    expect(rawModes.at(-1)).toBe(false);
    expect(await admins()).toEqual([]);
  });

  it('leaves an existing account with that email as it is', async () => {
    const existing = await createUser(t.db, { email: 'taken@example.test' });
    const { code } = await runTerminal(
      [`${PASSWORD}\r`, `${PASSWORD}\r`],
      ['--email', 'Taken@example.test', '--name', 'x'],
    );
    expect(code).toBe(1);
    expect(await admins()).toEqual([existing]);
  });
});
