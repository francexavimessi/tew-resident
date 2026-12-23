import { parseArgs } from 'node:util';

import { emailSchema } from '@tew-resident/shared/email';
import {
  fullNameSchema,
  MIN_ADMIN_PASSWORD_LENGTH,
  newPasswordSchema,
  passwordTooShortMessage,
} from '@tew-resident/shared/schemas/auth';
import type { z } from 'zod';

import { EnvError, envSchema, parseEnv } from '../config/env';
import { createDb } from '../db/client';
import { createLogger } from '../log';
import { createAdminAccount } from '../modules/auth/service';
import { createPrompter, PromptAborted, type PromptInput, type Prompter } from './prompt';

/**
 * `admin-create [--email <email>] [--name <name>]`: creates an ADMIN account in DATABASE_URL (AC-7,
 * R7). It asks for what is missing. The password is always asked for, twice and without showing
 * it, and is never an argument: arguments stay in the shell history and in process lists. From a
 * pipe, the first line of the input is the password.
 *
 * Exits 0 when the account was created, 1 when not (nothing is saved then), 130 on Ctrl+C.
 */
const USAGE = 'วิธีใช้: admin-create [--email <อีเมล>] [--name <ชื่อ>] (ระบบจะถามรหัสผ่านเอง)';
const DEFAULT_NAME = 'ผู้ดูแลระบบ';

const adminCreateEnvSchema = envSchema.pick({ DATABASE_URL: true, LOG_LEVEL: true });

export interface AdminCreateOptions {
  stdin?: PromptInput;
  /** Questions and results. */
  output?: NodeJS.WritableStream;
  env?: Record<string, string | undefined>;
}

/** Something to tell the person at the terminal. Never holds what they typed. */
class Refusal extends Error {}

function parse<Schema extends z.ZodType>(schema: Schema, value: string): z.output<Schema> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  throw new Refusal(result.error.issues[0]?.message ?? USAGE);
}

function readArguments(args: string[]) {
  try {
    const { values } = parseArgs({
      // `pnpm admin:create -- --email …` passes the `--` through.
      args: args[0] === '--' ? args.slice(1) : args,
      options: { email: { type: 'string' }, name: { type: 'string' } },
    });
    return values;
  } catch {
    // parseArgs repeats the argument it does not know, and that may be a password.
    throw new Refusal(USAGE);
  }
}

async function readPassword(prompter: Prompter): Promise<string> {
  const typed = await prompter.ask(`รหัสผ่าน (อย่างน้อย ${MIN_ADMIN_PASSWORD_LENGTH} ตัวอักษร): `, {
    hidden: true,
  });
  if (typed.length < MIN_ADMIN_PASSWORD_LENGTH) {
    throw new Refusal(passwordTooShortMessage(MIN_ADMIN_PASSWORD_LENGTH));
  }
  const password = parse(newPasswordSchema, typed);
  if (prompter.interactive) {
    const again = await prompter.ask('รหัสผ่านอีกครั้ง: ', { hidden: true });
    if (again !== password) throw new Refusal('รหัสผ่านทั้งสองครั้งไม่ตรงกัน');
  }
  return password;
}

export async function adminCreate(
  args: string[],
  { stdin = process.stdin, output = process.stderr, env: source }: AdminCreateOptions = {},
): Promise<number> {
  const say = (text: string) => void output.write(`${text}\n`);
  let prompter: Prompter | undefined;
  try {
    const { email: emailArgument, name } = readArguments(args);
    const env = parseEnv(adminCreateEnvSchema, source);

    prompter = createPrompter(stdin, output);
    if (emailArgument === undefined && !prompter.interactive) throw new Refusal(USAGE);
    const email = parse(emailSchema, emailArgument ?? (await prompter.ask('อีเมล: ')));
    const typedName =
      name ?? (prompter.interactive ? await prompter.ask(`ชื่อ [${DEFAULT_NAME}]: `) : '');
    const fullName = parse(fullNameSchema, typedName.trim() || DEFAULT_NAME);
    const password = await readPassword(prompter);
    prompter.close();

    const connection = createDb(env.DATABASE_URL, {
      max: 1,
      applicationName: 'tew-resident-admin-create',
    });
    try {
      const id = await createAdminAccount(connection.db, { email, fullName, password });
      if (id === null) throw new Refusal('มีบัญชีที่ใช้อีเมลนี้อยู่แล้ว ไม่มีการเปลี่ยนแปลง');
      say(`สร้างบัญชี ADMIN แล้ว (id ${id}) เข้าสู่ระบบได้ที่หน้า /login`);
      return 0;
    } catch (error) {
      if (error instanceof Refusal) throw error;
      // The logger removes row values, such as the email, from database errors.
      createLogger({ level: env.LOG_LEVEL }).fatal({ err: error }, 'admin-create failed');
      say('สร้างบัญชีไม่สำเร็จ ตรวจว่าฐานข้อมูลเปิดอยู่และ migrate แล้ว');
      return 1;
    } finally {
      await connection.close();
    }
  } catch (error) {
    if (error instanceof PromptAborted) {
      say('ยกเลิกแล้ว ไม่มีการสร้างบัญชี');
      return 130;
    }
    if (error instanceof Refusal || error instanceof EnvError) {
      say(error.message);
      return 1;
    }
    throw error;
  } finally {
    prompter?.close();
  }
}
