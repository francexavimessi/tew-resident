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

| ส่วน                | เวอร์ชัน                          |
| ------------------ | ------------------------------- |
| Node.js            | 24 LTS (`engines.node >=24`)    |
| pnpm               | 10.34.10                        |
| Next.js            | 16.5.2                          |
| React              | 19.3.1                          |
| Fastify            | 5.12.10                         |
| TypeScript         | 6.0.3 (`~6.0`)                  |
| Vitest             | 5.1.2                           |
| zod                | 4.6.7                           |
| ESLint             | 10.17.0                         |
| PostgreSQL         | 17 (image `postgres:17-trixie`) |
| Caddy              | 2.11 (image `caddy:2.11`)       |
| drizzle-orm        | 0.45.4                          |
| drizzle-kit        | 0.31.11                         |
| pg (node-postgres) | 8.23.1                          |
| nodemailer         | 10.6.8                          |

TypeScript อยู่ที่ 6.0.x เพราะ typescript-eslint 8 และ eslint-config-next 16 รองรับแค่ `<6.1.0` (ยังไม่รองรับ TypeScript 7)

## โครงสร้าง

```
apps/api                Fastify API, worker (งานเบื้องหลัง) และ CLI จาก build เดียวกัน
apps/api/src/db         Drizzle schema, client, room lock, migrator และ view room_status_view
apps/api/drizzle        SQL migration (0000_core, 0001_room_status_view, ...)
apps/api/test           integration test กับ PostgreSQL จริง (harness, factories, invariants)
apps/web                Next.js App Router — ไม่เข้าถึง DB ดึงข้อมูลผ่าน API อย่างเดียว
packages/shared         โค้ดที่ web และ api ใช้ร่วมกัน (เช่น money.ts) เป็น TypeScript source ไม่ต้อง build
compose.yaml            stack บนเครื่องครบชุด: db, mailpit, migrate, api, worker, web, caddy
deploy/Caddyfile        เส้นทางของ Caddy ใช้ร่วมกันทั้งบนเครื่องและ production
deploy/compose.prod.yaml  stack ของ production รันด้วย scripts/deploy.sh บน server เท่านั้น
deploy/backup/          image ของ backup ทุกวัน และ restore.sh
scripts/smoke.sh        ทดสอบ stack ทั้งชุดใน project แยก แล้วลบทิ้งเอง
scripts/prod-smoke.sh   ทดสอบ stack ของ production การ deploy ที่ล้ม และ rollback แบบเดียวกัน
scripts/backup-restore-test.sh  backup, ลบ server, restore แล้วเทียบทุกอย่าง
docs/deploy/            คู่มือ deploy
```

**จะ deploy ขึ้น server ให้เริ่มที่ [docs/deploy/README.md](docs/deploy/README.md)**

## รันทั้งระบบด้วยคำสั่งเดียว

```sh
docker compose up --build
```

ได้ระบบพร้อมข้อมูลตัวอย่างที่ `http://localhost:8080` และกล่องอีเมลที่ `http://localhost:8025` ไม่ต้องมี `.env` และไม่ต้องติดตั้ง Node ครั้งแรกใช้เวลาหลายนาที (build image และวาดรูปตัวอย่าง) หยุดด้วย Ctrl+C ข้อมูลยังอยู่

> ถ้าเคยสร้าง `tew-resident-db-1` ด้วย `docker run` หรือมีข้อมูลจาก `pnpm dev` อยู่แล้ว อ่าน "เมื่อมี DB ของ dev อยู่แล้ว" ก่อน

- เปิดด้วย `localhost` เท่านั้น ไม่ใช่ `127.0.0.1` เพราะ API รับเฉพาะ `Origin` ที่ตรงกับ `PUBLIC_SITE_URL`
- ทุกครั้งที่ start service `migrate` จะ apply migration ที่ค้าง แล้ว seed เฉพาะเมื่อ DB ยังไม่มีหอ (`--if-empty`) ข้อมูลที่มีอยู่ไม่ถูกเขียนทับ
- ไม่มีบัญชี admin เริ่มต้น สร้างเองหลังระบบขึ้นแล้ว: `docker compose exec api node dist/cli.js admin-create` หรือให้สร้างตอน start (เฉพาะเครื่อง dev รหัสอย่างน้อย 12 ตัว) แล้ว login ที่ `http://localhost:8080/login`:

  ```sh
  SEED_ADMIN_EMAIL=admin@dorm.example.com SEED_ADMIN_PASSWORD='local-only-password' docker compose up --build
  ```

- สั่งงานเบื้องหลังทันที: `docker compose exec worker node dist/cli.js jobs run <ชื่อ>`
- ทุก port เปิดเฉพาะ `127.0.0.1` ส่วน API ไม่เปิด port เลย เข้าได้ทาง Caddy เท่านั้น

ตัวแปรที่ปรับได้ (ใน shell หรือ `.env`):

| ตัวแปร                                                                                | ค่าเริ่มต้น                          | ใช้ทำอะไร                                                    |
| ------------------------------------------------------------------------------------ | -------------------------------- | ----------------------------------------------------------- |
| `LOCAL_HTTP_PORT`                                                                    | 8080                             | port ของเว็บ (`PUBLIC_SITE_URL` เปลี่ยนตาม)                    |
| `LOCAL_DB_PORT`, `LOCAL_SMTP_PORT`, `LOCAL_MAILPIT_PORT`                             | 5432, 1025, 8025                 | port ของ PostgreSQL และ Mailpit                             |
| `LOCAL_NET`                                                                          | `10.213.80`                      | 3 เลขแรกของ network /24 เปลี่ยนเมื่อ Docker แจ้ง `Pool overlaps` |
| `SEED_CONFIG`, `SEED_DEMO`                                                           | `seed/dorm.example.json`, `true` | หอที่ seed และข้อมูลจำลอง (ไฟล์ต้องอยู่ใน `apps/api/seed/`)         |
| `LOG_LEVEL`, `SITE_INDEXABLE`, `MAIL_HOURLY_CAP`, `AUTH_HMAC_KEY`, `TURNSTILE_*_KEY` | เหมือน `pnpm dev`                 | ดู `.env.example`                                            |

ค่าอื่นใน `.env` (เช่น `DATABASE_URL`, `UPLOADS_DIR`, `SMTP_URL`) เป็นของ `pnpm dev` และไม่มีผลกับ stack นี้ อีเมลทุกฉบับจึงไปที่ Mailpit เสมอ

### เมื่อมี DB ของ dev อยู่แล้ว

Stack นี้ใช้ volume `tew-resident_pgdata` เดียวกับ `pnpm db:up` แต่เก็บรูปใน volume `tew-resident_uploads` ไม่ใช่ `apps/api/.data/uploads` ของ `pnpm dev`

ถ้าแค่อยากลองระบบโดยไม่แตะ DB ของ dev ให้ใช้ project และ port แยก:

```sh
LOCAL_DB_PORT=5433 LOCAL_NET=10.213.79 docker compose -p tew-demo up --build
docker compose -p tew-demo down -v   # ลบเฉพาะ tew-demo
```

(ถ้า Mailpit ของ dev เปิดอยู่ ให้ตั้ง `LOCAL_SMTP_PORT=1026 LOCAL_MAILPIT_PORT=8026` ด้วย)

ถ้าต้องการให้ stack ใช้ DB ของ dev:

1. ถ้า container `tew-resident-db-1` สร้างด้วย `docker run` compose จะไม่รู้จักและหยุดที่ `Conflict. The container name "/tew-resident-db-1" is already in use` โดยไม่แตะ container หรือข้อมูล ให้ลบเฉพาะ container: `docker stop tew-resident-db-1 && docker rm tew-resident-db-1` ข้อมูลอยู่ใน volume จึงไม่หาย (ห้ามลบ volume) ถ้า container สร้างด้วย compose อยู่แล้ว compose จะสร้างใหม่ให้เองบน volume เดิม
2. `docker compose up --build` จะ apply migration ที่ค้างกับ DB นั้น และไม่ seed ถ้ามีหอแล้ว แต่ถ้าตั้ง `SEED_ADMIN_*` ไว้ จะเพิ่มบัญชี admin นั้น
3. รูปที่อัปโหลดผ่าน `pnpm dev` จะเป็น 404 จนกว่าจะคัดลอกเข้า volume:

   ```sh
   COPYFILE_DISABLE=1 tar -C apps/api/.data/uploads -cf - . | docker compose exec -T api tar -C /data/uploads -xf -
   ```

อย่ารัน stack นี้กับ `pnpm dev` พร้อมกันบน DB เดียวกัน เพราะเก็บรูปคนละที่

### ทดสอบ stack

`scripts/smoke.sh` (ต้องมี `curl` และ `jq`) build image, เริ่ม stack จากศูนย์ใน project `tew-smoke` ที่ `http://localhost:18080`, ตรวจ health, งานเบื้องหลัง, จำนวนห้อง, หน้าเว็บ, รูป และการปลอม `X-Forwarded-For` แล้วลบ container, network และ volume ของตัวเองเสมอ รันข้าง stack ที่ใช้งานอยู่ได้ ไม่รับชื่อ project อื่นนอกจาก `tew-smoke` หรือ `tew-smoke-<ชื่อ>` ตัวเลือกอยู่ที่หัวไฟล์

`scripts/prod-smoke.sh` ใช้ image ที่ `scripts/smoke.sh` build ไว้ (รันต่อกัน) deploy stack ของ production ด้วย `scripts/deploy.sh` ลงโฟลเดอร์ชั่วคราวใน project `tew-smoke-prod` ที่ `https://127.0.0.1:18443` ด้วย certificate ที่ Caddy ออกเอง ตรวจ HTTPS, header, ขนาดไฟล์, log, การปลอม IP, การ deploy ที่ล้มแล้วถอยกลับเอง และ `scripts/rollback.sh` แล้วลบทุกอย่างของตัวเอง

`scripts/backup-restore-test.sh` ใช้ image ชุดเดียวกัน ให้ backup ทำงานตามเวลา ลบ stack ทั้งหมด restore แล้วเทียบจำนวนแถวทุกตาราง, sha256 ของรูป และจำนวนห้อง รวมถึง restore ที่ล้มกลางทาง ใน project `tew-smoke-backup` (ประมาณ 4 นาที) GitHub Actions รันทุกสัปดาห์และเมื่อไฟล์ที่เกี่ยวข้องเปลี่ยน

## คำสั่ง

รันจาก root ของ repo

| คำสั่ง                    | ทำอะไร                                                                                                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm install`          | ติดตั้ง dependency ตาม lockfile                                                                                                                                 |
| `pnpm dev`              | รัน API ที่ `http://localhost:4000`, worker (อีเมล แจ้งเตือน และงานเบื้องหลัง) และเว็บที่ `http://localhost:3000` (เว็บส่ง `/api/*` และ `/media/*` ต่อไปที่ API เฉพาะตอน dev) |
| `pnpm lint`             | ESLint + ตรวจ format ด้วย Prettier                                                                                                                            |
| `pnpm format`           | จัด format ด้วย Prettier                                                                                                                                       |
| `pnpm typecheck`        | `tsc --noEmit` ทุก package                                                                                                                                    |
| `pnpm test`             | Vitest ทุก project รวม integration test ของ API — ต้องเปิด DB ก่อน (`pnpm vitest run --project api` เพื่อรันแค่ project เดียว)                                        |
| `pnpm test:unit`        | ทุก project ยกเว้น `api-integration` ไม่ต้องใช้ DB                                                                                                                |
| `pnpm test:integration` | เฉพาะ `api-integration` (ต้องเปิด DB)                                                                                                                          |
| `pnpm build`            | bundle API, worker และ CLI ไปที่ `apps/api/dist/` และ build เว็บแบบ standalone                                                                                  |
| `pnpm test:e2e`         | build แล้วรัน Playwright ทุก spec กับ production build (ดู "ทดสอบด้วย browser (e2e)")                                                                              |
| `pnpm db:up`            | `docker compose up -d --wait db` — เปิด PostgreSQL 17 ที่ `127.0.0.1:5432` แล้วรอจน healthy                                                                      |
| `pnpm db:migrate`       | apply migration ที่ยังไม่ได้รันไปที่ `DATABASE_URL` (รันซ้ำได้ ถ้าไม่มีอะไรใหม่จะไม่เปลี่ยนอะไร)                                                                               |
| `pnpm admin:create`     | สร้างบัญชี ADMIN ใน `DATABASE_URL` โดยถามอีเมล ชื่อ และรหัสผ่าน (ดู "บัญชีและการ login")                                                                                |
| `pnpm db:generate`      | สร้างไฟล์ migration จากการแก้ schema ใน `apps/api/src/db/schema/`                                                                                               |

ทุก task ต้องผ่าน `pnpm lint && pnpm typecheck && pnpm test && pnpm build` โดยเปิด DB ไว้ (`docker compose up -d --wait db`)

### ทดสอบด้วย browser (e2e)

```sh
docker compose up -d --wait db
pnpm --filter @tew-resident/e2e exec playwright install chromium   # ครั้งแรกครั้งเดียว
pnpm test:e2e                                                       # ทุก spec
pnpm --filter @tew-resident/e2e e2e csp booking                     # เฉพาะบาง spec หลัง build แล้ว
```

ระบบเปิด API, worker, เว็บ และ Mailpit ของตัวเองที่ port 3910–3917 กับฐานข้อมูล `tew_resident_e2e` ซึ่งล้างใหม่ทุกครั้ง จึงไม่แตะข้อมูลของ `pnpm dev` แต่ `pnpm test:e2e` เขียนทับ `apps/api/dist` และ `apps/web/.next`

| ตัวแปร                   | ค่าเริ่มต้น                                | ใช้เมื่อ                                             |
| ----------------------- | -------------------------------------- | ------------------------------------------------- |
| `E2E_MAILPIT_URL`       | ไม่ตั้ง: เปิด container Mailpit ให้เอง      | มี Mailpit อยู่แล้ว เช่น `http://127.0.0.1:8025`       |
| `E2E_SMTP_URL`          | port 1025 ของเครื่องใน `E2E_MAILPIT_URL` | Mailpit นั้นรับ SMTP ที่อื่น เช่น `smtp://127.0.0.1:2025` |
| `E2E_MAILPIT_SMTP_PORT` | `3916`                                 | port ชนกับโปรแกรมอื่น (Mailpit ที่ e2e เปิดเอง)         |
| `E2E_MAILPIT_HTTP_PORT` | `3917`                                 | เหมือนข้างบน สำหรับหน้าเว็บและ API ของ Mailpit         |

ทุก spec ใช้ `test` จาก `e2e/support/test.ts` ซึ่งทำให้ test ไม่ผ่านถ้า Content Security Policy ของเว็บบล็อกอะไรในหน้านั้น policy อยู่ที่ `apps/web/src/lib/security-policy.ts` ถ้าจะใช้ script หรือรูปจากเว็บอื่นต้องเพิ่มที่นั่น

`e2e/smoke-prod-like.spec.ts` ไม่อยู่ในชุดปกติ รันกับ stack แบบ production ผ่าน HTTPS ด้วย `scripts/smoke.sh && SMOKE_BROWSER=1 scripts/prod-smoke.sh`

## CI (GitHub Actions)

ทุก push รันการตรวจทั้งหมดใน `.github/workflows/ci.yml` และ push ใหม่ยกเลิกรอบเก่าของ branch เดียวกัน

| Job            | ตรวจอะไร                                                                                                                          |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `quality`      | actionlint, `pnpm audit --prod --audit-level=high`, `pnpm lint`, `pnpm typecheck`, `pnpm test:unit`                               |
| `integration`  | `pnpm test:integration` กับ PostgreSQL 17                                                                                          |
| `build`        | `pnpm build` แล้วส่งผลให้ job e2e                                                                                                    |
| `e2e`          | Playwright ทุก spec กับ production build แบ่งรันพร้อมกัน 2 ส่วน                                                                          |
| `e2e-alt-dorm` | spec ของหน้า public และ SEO กับ `seed/dorm.alt.json` (หอที่ไม่ใช่ 5 ชั้น ชั้นละ 10 ห้อง)                                                     |
| `docker`       | build image แล้วรัน `scripts/smoke.sh` กับหอทั้งสองแบบ, `scripts/check-docs.sh` และ `scripts/prod-smoke.sh` พร้อมการจองครบวงจรผ่าน HTTPS |
| `lighthouse`   | Lighthouse แบบ mobile กับ image จาก job `docker` ใช้ค่ากลางของ 3 รอบ เกณฑ์อยู่ใน `lighthouserc.json`                                    |

- เมื่อ `e2e` หรือ `lighthouse` ไม่ผ่าน ดาวน์โหลด report ได้จากหน้า run (เก็บ 7 วัน) เปิด trace ด้วย `pnpm --filter @tew-resident/e2e exec playwright show-trace <trace.zip>`
- PR จาก branch ใน repo นี้ใช้ผลจาก push ไม่รันซ้ำ ส่วน PR จาก fork รันผ่าน `pull-request.yml`
- CI ตรวจ commit ของ branch เอง ไม่ใช่ผลหลัง merge จึงควร merge `main` ล่าสุดเข้า branch ก่อน merge PR
- push ไป `main` รันผ่าน `release.yml`: ถ้าผ่านทุก job จะ push image ชุดที่ทดสอบแล้วไปที่ `ghcr.io/<owner>/tew-resident-api:<sha>`, `tew-resident-web:<sha>` และ `tew-resident-backup:<sha>` (linux/amd64)
- ซ้อม rollback ไป release ที่อยู่ใน GHCR จริง: Actions → **rollback-rehearsal** → Run workflow แล้วใส่ sha เต็มของ release นั้น ระบบจะ deploy ถอยไป และตรวจว่าสถานะห้องไม่เปลี่ยน
- ไม่ต้องตั้ง secret ใด ๆ การ push image ใช้ `GITHUB_TOKEN` ของ Actions
- Dependabot (`.github/dependabot.yml`) เปิด PR อัปเดตเดือนละครั้ง

## Environment

```sh
cp .env.example .env
```

`.env.example` มีแต่ค่าตัวอย่าง ห้ามใส่ค่าจริงลงใน repo `pnpm dev` โหลด `.env` ที่ root ให้ API และ worker
API และ worker ตรวจ env ด้วย zod ตอนเริ่ม ถ้าขาดหรือผิด process จะหยุดและบอกชื่อตัวแปร (ไม่พิมพ์ค่า)

## Log ของ API

API เขียน log เป็น JSON ไปที่ stdout ทุกบรรทัดของ request มี `requestId` (ตรงกับ header `x-request-id` ของ response) และบรรทัด `request completed` มี `responseTime`
ไม่มีการ log request body หรือ header และ key ที่เป็นข้อมูลลับหรือข้อมูลส่วนบุคคล (`password`, `token`, `secret`, `cookie`, `authorization`, `email`, `phone`, `code` และ `contact*`) ถูกแทนด้วย `[REDACTED]` ทุกระดับ — รายละเอียดอยู่ใน `apps/api/src/log.ts`

## บัญชีและการ login

ไม่มีหน้าสมัครสมาชิก: บัญชี ADMIN คนแรกสร้างด้วยคำสั่ง ส่วนบัญชีผู้อาศัยระบบจะสร้างให้ตอน check-in

```sh
pnpm db:migrate     # ถ้ายังไม่ได้ migrate
pnpm admin:create   # ใช้ DATABASE_URL จาก .env
```

คำสั่งจะถามอีเมล ชื่อ (กด Enter เพื่อใช้ "ผู้ดูแลระบบ") และรหัสผ่านอย่างน้อย 12 ตัว 2 ครั้ง ตอนพิมพ์รหัสหน้าจอจะไม่แสดงอะไรเลย ซึ่งเป็นเรื่องปกติ

- ใส่ `--email <อีเมล>` และ `--name <ชื่อ>` ล่วงหน้าได้ แต่รหัสผ่านใส่เป็น argument ไม่ได้ เพราะจะค้างใน history ของ shell ในสคริปต์ให้ส่งรหัสทาง stdin (บรรทัดแรก) คู่กับ `--email`
- อีเมลที่มีบัญชีอยู่แล้วจะไม่ถูกแก้ ถ้าสร้างไม่สำเร็จคำสั่งจะ exit 1
- จาก build (`pnpm build`) ใช้ `node dist/cli.js admin-create` ใน `apps/api` โดยตั้ง `DATABASE_URL` เอง เพราะ build ไม่อ่าน `.env`

กติกาของการ login (`apps/api/src/modules/auth/`)

- Session ของ ADMIN อยู่ 12 ชั่วโมงนับจาก login ส่วนผู้อาศัย 30 วันนับจากการใช้ครั้งล่าสุด (บันทึกลง DB ไม่เกินชั่วโมงละครั้งต่อ session)
- ใส่รหัสผิด 5 ครั้งต่ออีเมล หรือ 20 ครั้งต่อ IP ใน 15 นาที ต้องรอแม้ใส่รหัสถูก เจ้าของอีเมลที่ถูกล็อกเข้าได้ทันทีด้วยลิงก์รีเซ็ตรหัสทางอีเมล (ขอได้ 3 ครั้งต่ออีเมล หรือ 10 ครั้งต่อ IP ต่อชั่วโมง)
- Request ที่ไม่ใช่ GET/HEAD ต้องมี `Origin` ตรงกับ `PUBLIC_SITE_URL` ไม่งั้นได้ 403 บนเครื่อง dev จึงต้องเปิดเว็บที่ `http://localhost:3000` (ไม่ใช่ `127.0.0.1`) และถ้าเรียก API ด้วย `curl` ให้ใส่ `-H 'Origin: http://localhost:3000'`

## อีเมลและการแจ้งเตือน

ทุก action บันทึก event (มีแค่ id) ลง `outbox_events` ใน transaction เดียวกัน แล้ว worker ส่งแจ้งเตือนในระบบและอีเมลทีหลัง อีเมลที่ล้มจึงไม่ทำให้ action ล้ม (`apps/api/src/modules/notifications/`)

- API ไม่ส่งเอง (ยกเว้นปุ่มทดสอบส่งอีเมลใน Settings) ถ้าไม่มี worker จะไม่มีอีเมลหรือแจ้งเตือนออกไป แต่ event ยังอยู่และถูกส่งเมื่อ worker กลับมา `pnpm dev` รัน worker ให้แล้ว
- ถ้าไม่ตั้ง `SMTP_URL` API และ worker ยังเริ่มได้ แต่ worker เตือนใน log และไม่ส่งอีเมล: `notification_deliveries` เป็น `SKIPPED` ส่วนแจ้งเตือนในระบบยังทำงาน (production ไม่เริ่มถ้าไม่มี `SMTP_URL`, `MAIL_FROM`, `AUTH_HMAC_KEY`, `PUBLIC_SITE_URL` และ `TURNSTILE_SECRET_KEY`)
- ส่งไม่สำเร็จจะลองใหม่หลัง 1, 5, 15 นาที, 1 และ 6 ชั่วโมง แล้วเป็น `FAILED` พร้อม log ระดับ warn
- ถ้า process ตายหลังส่งแต่ก่อนบันทึกผล อีเมลฉบับนั้นอาจถูกส่งซ้ำ (at least once) อีเมลยืนยันที่ส่งซ้ำมีรหัสใหม่เสมอ และใช้ได้เฉพาะรหัสล่าสุด
- รหัสและลิงก์ที่มี token อยู่ในอีเมลเท่านั้น ไม่มีใน DB (เก็บแค่ hash) และไม่มีใน log

ดูอีเมลจริงบนเครื่องด้วย Mailpit (รับทุกฉบับไว้เอง ไม่ส่งออกไปไหน) เปิดอ่านที่ `http://localhost:8025`

```sh
docker compose up -d mailpit
# หรือถ้าไม่มี docker compose
docker run -d --name tew-resident-mailpit -p 127.0.0.1:1025:1025 -p 127.0.0.1:8025:8025 axllent/mailpit:v1.35
```

แล้วใส่ใน `.env` และเริ่ม `pnpm dev` ใหม่

```sh
SMTP_URL=smtp://127.0.0.1:1025
MAIL_FROM=Tew Resident <no-reply@tew-resident.example>
```

## Worker

`apps/api/src/worker.ts` (จาก build: `node dist/worker.js` ใน `apps/api` ด้วย env ชุดเดียวกับ API) รันงานเบื้องหลังทั้งหมดใน `apps/api/src/jobs/` รันพร้อมกันหลายตัวได้ แต่ละงานมี advisory lock จึงไม่ทำซ้ำ

| งาน (`jobs run <ชื่อ>`) | เมื่อไร                    | ทำอะไร                                                                                                                                                                              |
| --------------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hold-sweep`          | ทุก 60 วินาที               | การจอง PENDING ที่หมดเวลา hold → EXPIRED และแจ้งผู้จอง                                                                                                                                   |
| `dispatch`            | ทันทีที่มี event และทุก 5 วินาที | ส่งแจ้งเตือนในระบบและอีเมล                                                                                                                                                              |
| `verification-sweep`  | ทุก 15 นาที                | ลบคำขอที่ไม่ยืนยันอีเมลเกิน 24 ชั่วโมงและลิงก์ล่าสุดหมดอายุแล้ว พร้อมสลิป                                                                                                                            |
| `invariants`          | 03:00 (เวลาไทย)          | ตรวจว่าข้อมูลไม่ขัดกันเอง ถ้าพบจะ log ระดับ error พร้อมจำนวนและ id                                                                                                                           |
| `housekeeping`        | 04:00 (เวลาไทย)          | ลบ session และลิงก์ที่หมดอายุ, `rate_events` เกิน 30 วัน, คำขอที่ยืนยันแล้วเกิน 30 วัน, แจ้งเตือนที่อ่านแล้วเกิน 180 วัน, event ที่ส่งครบเกิน 180 วัน (พร้อมแจ้งเตือนของ event นั้น) และไฟล์ที่ไม่มีใครอ้างถึงเกิน 24 ชั่วโมง |

- งานรายวันที่พลาดไปเพราะ worker ไม่ได้รัน จะรันหนึ่งครั้งทันทีที่ worker เริ่ม ถ้างานล้มจะลองใหม่ทุก 15 นาที
- สั่งรันทันที 1 รอบ: `pnpm --filter @tew-resident/api cli jobs run <ชื่อ>` หรือจาก build `node dist/cli.js jobs run <ชื่อ>` — exit 0 สำเร็จ, 1 ไม่สำเร็จหรือ `invariants` พบข้อมูลที่ขัดกัน, 2 ไม่มีงานชื่อนี้
- `GET /api/health` มี `jobs`: `ok` เมื่อ `hold-sweep` และ `dispatch` สำเร็จภายใน 5 นาทีที่ผ่านมา, `starting` ช่วง 5 นาทีแรกที่ยังไม่เคยสำเร็จ, `stale` (503) เมื่อ worker หยุดหรืองานล้มต่อเนื่อง
- เมื่อได้ SIGTERM worker รอให้ขั้นที่ทำอยู่จบไม่เกิน 40 วินาที

### โฟลเดอร์รูปกับฐานข้อมูลต้องเป็นคู่กัน

`housekeeping` ลบไฟล์ใน `UPLOADS_DIR` ที่ไม่มีแถวใน `files` ด้วย เพื่อไม่ให้รูปหายเมื่อ `DATABASE_URL` ชี้ไปฐานข้อมูลอื่น งานนี้จะไม่ลบไฟล์กลุ่มนี้เลย และ log `uploads without a row were kept` พร้อม `reason` เมื่อ

- `another-database` — มีฐานข้อมูลอื่นเคยใช้โฟลเดอร์นี้ (แต่ละฐานข้อมูลทิ้งไฟล์ไว้ใน `databases/` ของโฟลเดอร์ก่อนเก็บไฟล์แรก ฐานข้อมูลที่ restore จาก backup นับเป็นฐานข้อมูลอื่น)
- `older-than-database` — มีไฟล์ที่เก่ากว่าฐานข้อมูล
- `too-many` — ไฟล์ที่ไม่มีแถวมีมากเกินไป (เกิน 10% ของทั้งหมด และเกิน 5 ไฟล์หรือเกินจำนวนที่มีแถว)

ถ้าเริ่มฐานข้อมูลใหม่ ให้ใช้โฟลเดอร์ใหม่ด้วย ถ้าแน่ใจว่าโฟลเดอร์เป็นของฐานข้อมูลปัจจุบันเท่านั้น (เช่นหลัง restore) ให้ลบโฟลเดอร์ `databases/` ใน `UPLOADS_DIR`

## ยืนยันอีเมลของผู้จองและกันบอท

ผู้จองไม่มีบัญชี ทุกคำขอ (จอง นัดดูห้อง ดูรายการที่ `/my/bookings`) ต้องยืนยันอีเมลด้วยรหัส 6 หลักหรือลิงก์ก่อน (`apps/api/src/modules/verification/`) ลำดับคือ Turnstile → จำกัดจำนวน → ส่งอีเมล → ยืนยัน → ทำรายการ

- `TURNSTILE_SECRET_KEY`: secret key ของ Cloudflare Turnstile ถ้าไม่ตั้งบนเครื่อง dev จะใช้ test key สาธารณะของ Cloudflare ที่ยอมรับทุก token (ยังต้องต่ออินเทอร์เน็ต ถ้า Cloudflare ไม่ตอบใน 5 วินาทีจะได้ 503) production ต้องตั้งค่าจริง และไม่เริ่มถ้าเป็น test key เว้นแต่ตั้ง `ALLOW_TEST_CAPTCHA=true` ซึ่งใช้เฉพาะใน CI
- Token ต้องมาจาก hostname ของ `PUBLIC_SITE_URL` และ action ของฟอร์มนั้น (`booking`, `visit`, `lookup`)
- `MAIL_HOURLY_CAP` (ค่าเริ่มต้น 200): จำนวนอีเมลยืนยันต่อชั่วโมงทั้งระบบ ถ้าเกินจะตอบ 429 และแจ้ง admin ไม่เกินชั่วโมงละครั้ง
- บนเครื่อง dev ต้องตั้ง `SMTP_URL` (Mailpit) ถ้าไม่ตั้งจะไม่มีรหัสให้ยืนยัน
- `/my/bookings` ตอบเหมือนกันไม่ว่าอีเมลนั้นมีการจองหรือไม่ แก้โค้ดส่วนนี้แล้วต้องรัน `apps/api/test/booker-lookup.test.ts`
- Test ใช้ `createFakeCaptcha()` (`apps/api/src/captcha/fake.ts`) ไม่มี test ใดเรียก Cloudflare

## ฐานข้อมูล (PostgreSQL 17)

```sh
docker compose up -d --wait db   # หรือ pnpm db:up
pnpm db:migrate                  # ใช้ DATABASE_URL จาก .env (ค่าใน .env.example ชี้ไปที่ db นี้)
pnpm test                        # unit + integration
```

- `compose.yaml` มี service `db` (image `postgres:17-trixie`, volume `pgdata`, healthcheck `pg_isready`) เปิด port ให้เฉพาะ `127.0.0.1:5432` user/password ในไฟล์ใช้บนเครื่อง dev เท่านั้น ห้ามใช้ที่อื่น
- ลบข้อมูลทั้งหมดบนเครื่อง ทั้ง DB และรูปใน volume `uploads`: `docker compose down -v` (กู้คืนไม่ได้)
- Migration อยู่ที่ `apps/api/drizzle/` เป็นไฟล์ SQL ที่รีวิวได้ และเพิ่มได้อย่างเดียว (ไม่มี DROP/RENAME ของของเดิม) `pnpm db:migrate` apply ทุกไฟล์ที่ยังไม่ได้รันใน transaction เดียว และถือ advisory lock ไว้ จึงรันพร้อมกันหลายตัวได้โดยไม่ซ้ำ
- แก้ schema: แก้ `apps/api/src/db/schema/*.ts` → `pnpm db:generate --name <ชื่อ>` → อ่าน SQL ที่ได้ → `pnpm db:migrate`; SQL ที่เขียนเอง (เช่น view): `pnpm db:generate --custom --name <ชื่อ>` แล้วใส่ SQL ในไฟล์ว่างที่ได้
- สถานะห้องไม่ถูกเก็บในตาราง แต่คำนวณจาก view `room_status_view` (migration `0001`)
- Error จาก DB (เช่น unique/check violation) มีค่าของแถว เช่นอีเมลและเบอร์โทร: `log.ts` ตัดค่าเหล่านี้ออกก่อนเขียน log เสมอ เหลือแค่ SQLSTATE, ชื่อ constraint/ตาราง และ SQL แบบมี `$1` และห้ามเปิด option `logger` ของ Drizzle

### Integration test

- อยู่ที่ `apps/api/test/` เป็น Vitest project `api-integration` (`apps/api/vitest.integration.config.ts`) ส่วน unit test (project `api`) ไม่แตะ DB
- อ่าน `TEST_DATABASE_URL` จาก env หรือ `.env` ถ้าไม่ตั้งจะใช้ db ของ compose (`.../tew_resident_test`) ชื่อ DB ต้องลงท้ายด้วย `_test`
- ตอนเริ่มรัน global setup สร้าง `<ชื่อ>_template` แล้ว migrate ด้วยโค้ดเดียวกับ `pnpm db:migrate`; แต่ละ worker ของ Vitest copy template เป็น `<ชื่อ>_w<N>` ของตัวเอง และล้างทุกตารางก่อนแต่ละ test; จบแล้วลบ DB ทดสอบทั้งหมด — รันได้ทีละชุดต่อ 1 server
- เขียน test ใหม่: `const t = useTestDb()` จาก `test/db.ts`, สร้างข้อมูลด้วย `test/factories.ts`, ตรวจ error ด้วย `catchPgError(...)` และเรียก `assertInvariants(t.db)` จาก `test/invariants.ts` หลังแต่ละ scenario ของ domain
- Test ที่ต้องอ่านอีเมล: `createTestNotifications(t.db)` จาก `test/mail-capture.ts` เก็บอีเมลไว้ในหน่วยความจำ (`runOnce()` ส่งสิ่งที่ถึงเวลา, `codeIn(...)`/`tokenIn(...)` อ่านรหัสและ token)
