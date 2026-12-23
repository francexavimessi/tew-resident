# tew-resident

ระบบจองหอพักพร้อมระบบหลังบ้าน — spec และแผนงานอยู่ที่ `docs/specs/DRAFT-dorm-booking-system.md`

## สิ่งที่ต้องมี

- **Node.js 24 LTS** — เวอร์ชันอยู่ใน `.nvmrc` (`nvm use`) และ `engines.node` คือ `>=24`
- **Docker** พร้อม Compose v2 (`docker compose`) — สำหรับ PostgreSQL บนเครื่อง (Docker Desktop หรือ Colima + plugin `docker-compose`)
- **pnpm 10.34.10** — ตรงกับ `packageManager` ใน `package.json` เลือกวิธีใดวิธีหนึ่ง:
  - Node 24 มี corepack มาด้วย: `corepack enable` ครั้งเดียว แล้วใช้ `pnpm` ได้เลย (corepack ใช้เวอร์ชันจาก `packageManager` เอง)
  - Node 25 ขึ้นไปไม่มี corepack มาด้วย: `npm install -g corepack && corepack enable`
  - ไม่อยากติดตั้งอะไร: ใช้ `npx pnpm@10.34.10 <คำสั่ง>` แทน `pnpm <คำสั่ง>`

## เวอร์ชันที่ pin ไว้

`package.json` ล็อก major ไว้ (`^`) และ `pnpm-lock.yaml` ล็อกเวอร์ชันจริง

| ส่วน                | เวอร์ชัน                       |
| ------------------ | ---------------------------- |
| Node.js            | 24 LTS (`engines.node >=24`) |
| pnpm               | 10.34.10                     |
| Next.js            | 16.5.2                       |
| React              | 19.3.1                       |
| Fastify            | 5.12.10                      |
| TypeScript         | 6.0.3 (`~6.0`)               |
| Vitest             | 5.1.2                        |
| zod                | 4.6.7                        |
| ESLint             | 10.17.0                      |
| PostgreSQL         | 17 (image `postgres:17`)     |
| drizzle-orm        | 0.45.4                       |
| drizzle-kit        | 0.31.11                      |
| pg (node-postgres) | 8.23.1                       |

TypeScript อยู่ที่ 6.0.x เพราะ typescript-eslint 8 และ eslint-config-next 16 รองรับแค่ `<6.1.0` (ยังไม่รองรับ TypeScript 7)

## โครงสร้าง

```
apps/api                Fastify API (ต่อไปจะมี worker และ CLI ใน image เดียวกัน)
apps/api/src/db         Drizzle schema, client, room lock, migrator และ view room_status_view
apps/api/drizzle        SQL migration (0000_core, 0001_room_status_view, ...)
apps/api/test           integration test กับ PostgreSQL จริง (harness, factories, invariants)
apps/web                Next.js App Router — ไม่เข้าถึง DB ดึงข้อมูลผ่าน API อย่างเดียว
packages/shared         โค้ดที่ web และ api ใช้ร่วมกัน (เช่น money.ts) เป็น TypeScript source ไม่ต้อง build
compose.yaml            stack บนเครื่อง: ตอนนี้มีแค่ db (PostgreSQL 17)
```

## คำสั่ง

รันจาก root ของ repo

| คำสั่ง                    | ทำอะไร                                                                                                                  |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `pnpm install`          | ติดตั้ง dependency ตาม lockfile                                                                                            |
| `pnpm dev`              | รัน API ที่ `http://localhost:4000` และเว็บที่ `http://localhost:3000` (เว็บส่ง `/api/*` และ `/media/*` ต่อไปที่ API เฉพาะตอน dev) |
| `pnpm lint`             | ESLint + ตรวจ format ด้วย Prettier                                                                                       |
| `pnpm format`           | จัด format ด้วย Prettier                                                                                                  |
| `pnpm typecheck`        | `tsc --noEmit` ทุก package                                                                                               |
| `pnpm test`             | Vitest ทุก project รวม integration test ของ API — ต้องเปิด DB ก่อน (`pnpm vitest run --project api` เพื่อรันแค่ project เดียว)   |
| `pnpm test:unit`        | ทุก project ยกเว้น `api-integration` ไม่ต้องใช้ DB                                                                           |
| `pnpm test:integration` | เฉพาะ `api-integration` (ต้องเปิด DB)                                                                                     |
| `pnpm build`            | bundle API ไปที่ `apps/api/dist/` และ build เว็บแบบ standalone                                                             |
| `pnpm db:up`            | `docker compose up -d --wait db` — เปิด PostgreSQL 17 ที่ `127.0.0.1:5432` แล้วรอจน healthy                                 |
| `pnpm db:migrate`       | apply migration ที่ยังไม่ได้รันไปที่ `DATABASE_URL` (รันซ้ำได้ ถ้าไม่มีอะไรใหม่จะไม่เปลี่ยนอะไร)                                          |
| `pnpm db:generate`      | สร้างไฟล์ migration จากการแก้ schema ใน `apps/api/src/db/schema/`                                                          |

ทุก task ต้องผ่าน `pnpm lint && pnpm typecheck && pnpm test && pnpm build` โดยเปิด DB ไว้ (`docker compose up -d --wait db`)

## Environment

```sh
cp .env.example .env
```

`.env.example` มีแต่ค่าตัวอย่าง ห้ามใส่ค่าจริงลงใน repo `pnpm dev` โหลด `.env` ที่ root ให้ API
API ตรวจ env ด้วย zod ตอนเริ่ม ถ้าขาดหรือผิด process จะหยุดและบอกชื่อตัวแปร (ไม่พิมพ์ค่า)

## Log ของ API

API เขียน log เป็น JSON ไปที่ stdout ทุกบรรทัดของ request มี `requestId` (ตรงกับ header `x-request-id` ของ response) และบรรทัด `request completed` มี `responseTime`
ไม่มีการ log request body หรือ header และ key ที่เป็นข้อมูลลับหรือข้อมูลส่วนบุคคล (`password`, `token`, `secret`, `cookie`, `authorization`, `email`, `phone`, `code` และ `contact*`) ถูกแทนด้วย `[REDACTED]` ทุกระดับ — รายละเอียดอยู่ใน `apps/api/src/log.ts`

## ฐานข้อมูล (PostgreSQL 17)

```sh
docker compose up -d --wait db   # หรือ pnpm db:up
pnpm db:migrate                  # ใช้ DATABASE_URL จาก .env (ค่าใน .env.example ชี้ไปที่ db นี้)
pnpm test                        # unit + integration
```

- `compose.yaml` มี service `db` (image `postgres:17`, volume `pgdata`, healthcheck `pg_isready`) เปิด port ให้เฉพาะ `127.0.0.1:5432` user/password ในไฟล์ใช้บนเครื่อง dev เท่านั้น ห้ามใช้ที่อื่น
- ลบข้อมูลทั้งหมดของ DB บนเครื่อง: `docker compose down -v`
- Migration อยู่ที่ `apps/api/drizzle/` เป็นไฟล์ SQL ที่รีวิวได้ และเพิ่มได้อย่างเดียว (ไม่มี DROP/RENAME ของของเดิม) `pnpm db:migrate` apply ทุกไฟล์ที่ยังไม่ได้รันใน transaction เดียว และถือ advisory lock ไว้ จึงรันพร้อมกันหลายตัวได้โดยไม่ซ้ำ
- แก้ schema: แก้ `apps/api/src/db/schema/*.ts` → `pnpm db:generate --name <ชื่อ>` → อ่าน SQL ที่ได้ → `pnpm db:migrate`; SQL ที่เขียนเอง (เช่น view): `pnpm db:generate --custom --name <ชื่อ>` แล้วใส่ SQL ในไฟล์ว่างที่ได้
- สถานะห้องไม่ถูกเก็บในตาราง แต่คำนวณจาก view `room_status_view` (migration `0001`)
- Error จาก DB (เช่น unique/check violation) มีค่าของแถว เช่นอีเมลและเบอร์โทร: `log.ts` ตัดค่าเหล่านี้ออกก่อนเขียน log เสมอ เหลือแค่ SQLSTATE, ชื่อ constraint/ตาราง และ SQL แบบมี `$1` และห้ามเปิด option `logger` ของ Drizzle

### Integration test

- อยู่ที่ `apps/api/test/` เป็น Vitest project `api-integration` (`apps/api/vitest.integration.config.ts`) ส่วน unit test (project `api`) ไม่แตะ DB
- อ่าน `TEST_DATABASE_URL` จาก env หรือ `.env` ถ้าไม่ตั้งจะใช้ db ของ compose (`.../tew_resident_test`) ชื่อ DB ต้องลงท้ายด้วย `_test`
- ตอนเริ่มรัน global setup สร้าง `<ชื่อ>_template` แล้ว migrate ด้วยโค้ดเดียวกับ `pnpm db:migrate`; แต่ละ worker ของ Vitest copy template เป็น `<ชื่อ>_w<N>` ของตัวเอง และล้างทุกตารางก่อนแต่ละ test; จบแล้วลบ DB ทดสอบทั้งหมด — รันได้ทีละชุดต่อ 1 server
- เขียน test ใหม่: `const t = useTestDb()` จาก `test/db.ts`, สร้างข้อมูลด้วย `test/factories.ts`, ตรวจ error ด้วย `catchPgError(...)` และเรียก `assertInvariants(t.db)` จาก `test/invariants.ts` หลังแต่ละ scenario ของ domain
