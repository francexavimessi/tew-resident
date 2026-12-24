# คู่มือ deploy

สำหรับคนที่ไม่เคย deploy มาก่อน ทำตามลำดับได้เลย ตัวอย่างทั้งหมดใช้โดเมนสมมติ `dorm.example.com`

- ครั้งแรก: [เตรียมของ](#สิ่งที่ต้องมีก่อนเริ่ม) → [เตรียม server](server-bootstrap.md) → [Deploy ครั้งแรก](#deploy-ครั้งแรก)
- เว็บรันอยู่แล้ว: [อัปเดต](#อัปเดตเป็นเวอร์ชันใหม่) · [Rollback](#rollback) · [ปัญหาที่พบบ่อย](#ปัญหาที่พบบ่อย)

## ภาพรวมระบบ

ทุกอย่างรันด้วย Docker บน server เครื่องเดียว 1 เครื่องต่อ 1 หอ

```
อินเทอร์เน็ต ── 80, 443 ──> caddy (HTTPS)
                             ├─ /api, /media ──> api ──┬──> db (PostgreSQL)
                             └─ หน้าอื่นทั้งหมด ──> web ──┘
                            worker (งานเบื้องหลังและอีเมล) ──> db, บริการอีเมล
```

- **caddy** รับทุกคำขอ ขอและต่ออายุ certificate ของ Let's Encrypt เอง และส่ง `http://` กับ `www.` ไปที่ `https://dorm.example.com`
- **db** ไม่เปิด port ออกนอกเครื่อง เข้าได้จาก container ของระบบเท่านั้น
- ข้อมูลอยู่ใน Docker volume: `tew-resident_prod_pgdata` (ฐานข้อมูล) และ `tew-resident_prod_uploads` (รูปและสลิป) **ห้ามลบ** และห้ามใช้ `docker compose down -v` หรือ `docker volume prune` บน server
- แต่ละ container มีเพดานหน่วยความจำ เพื่อไม่ให้ตัวหนึ่งทำให้ฐานข้อมูลล้ม

ไฟล์บน server อยู่ใน `/opt/tew-resident`:

| ไฟล์                              | คืออะไร                                                   |
| -------------------------------- | -------------------------------------------------------- |
| `.env`                           | ค่าตั้งและรหัสลับ แก้ด้วยมือ                                   |
| `.env.deployed`                  | ค่าตั้งของเวอร์ชันที่รันอยู่ ระบบใช้ตอนถอยกลับ อย่าแก้              |
| `.env.bak-<เวลา>`                | สำเนา `.env` ก่อน deploy แต่ละครั้ง (เก็บ 10 ไฟล์ล่าสุด)          |
| `repo/`                          | clone ของ repo นี้ ใช้รัน `scripts/deploy.sh`                |
| `releases/<sha>/`                | ไฟล์ compose และ Caddyfile ของแต่ละเวอร์ชัน                  |
| `current`                        | ลิงก์ไปเวอร์ชันที่รันอยู่                                        |
| `.deployed-tag`, `.previous-tag` | sha ที่รันอยู่ และตัวก่อนหน้า                                   |
| `backups/`                       | สำเนาฐานข้อมูลก่อน deploy แต่ละครั้ง (เก็บ 10 ไฟล์ล่าสุด)          |
| `logs/`                          | บันทึกของการ deploy                                        |

**sha** คือเลขประจำ commit ใน git ยาว 40 ตัว ใช้บอกว่าจะรันเวอร์ชันไหน

## สิ่งที่ต้องมีก่อนเริ่ม

| สิ่งที่ต้องมี            | ใช้ทำอะไร                                                                                      |
| ------------------- | -------------------------------------------------------------------------------------------- |
| โดเมน               | ที่อยู่ของเว็บ                                                                                     |
| Server (VPS)        | เครื่องที่รันระบบ ดูหัวข้อถัดไป                                                                       |
| บริการส่งอีเมลแบบ SMTP  | ส่งรหัสยืนยันและแจ้งเตือน ต้องยืนยันโดเมนกับผู้ให้บริการก่อน (ตั้ง DNS ตามที่เขาบอก) ถ้าไม่มี ระบบไม่ start             |
| บัญชี Cloudflare      | สร้าง Turnstile widget กันบอท (hostname = โดเมนของหอ) จะได้ site key และ secret key ไม่ต้องย้าย DNS ไป Cloudflare |
| สิทธิ์ใน GitHub repo นี้ | เพิ่ม deploy key และสร้าง token สำหรับโหลด image                                                    |

### Hosting ที่แนะนำ

ระบบรันบน VPS ของเจ้าไหนก็ได้ที่มี Ubuntu และ CPU แบบ x86-64 ขนาด **2 vCPU และ RAM 2 GB** พอสำหรับหอเดียว (มากกว่านี้จะสบายขึ้น) เพราะ image ถูก build ใน GitHub Actions ไม่ได้ build บน server

- ตัวเลือกราคาประหยัด: VPS ขนาดเล็กใน region สิงคโปร์ เช่น DigitalOcean Basic Droplet
- ถ้าต้องการเก็บข้อมูลในไทย ใช้ VPS ของผู้ให้บริการไทยได้โดยไม่ต้องแก้อะไร
- บริการอีเมลที่ใช้ได้ เช่น Amazon SES, Brevo, Postmark, Resend หรือ Mailgun

ราคา แพ็กเกจฟรี และเงื่อนไขเปลี่ยนได้ตลอด คู่มือนี้จึงไม่ระบุตัวเลข ให้ตรวจที่เว็บของผู้ให้บริการก่อนซื้อ

## Deploy ครั้งแรก

ทำ [เตรียม server](server-bootstrap.md) ให้จบก่อน จากนี้ทุกคำสั่งพิมพ์บน server หลัง `ssh deploy@<IP ของ server>`

### 1. สร้างไฟล์ `.env`

```sh
cd /opt/tew-resident/repo
install -m 600 deploy/.env.production.example /opt/tew-resident/.env
openssl rand -hex 24   # ใช้เป็น POSTGRES_PASSWORD
openssl rand -hex 32   # ใช้เป็น AUTH_HMAC_KEY
nano /opt/tew-resident/.env
```

ใส่ค่าทุกบรรทัดที่เป็น `CHANGE_ME` และเปลี่ยน `DOMAIN` คำอธิบายของแต่ละค่าอยู่ในไฟล์ บันทึกใน nano ด้วย Ctrl+O, Enter แล้วออกด้วย Ctrl+X

- `SITE_INDEXABLE` ให้เป็น `false` ไว้ก่อน Google จะได้ไม่เก็บข้อมูลตัวอย่าง
- ถ้าไม่ได้ตั้ง DNS ของ `www` ให้ลบ `true` หลัง `REDIRECT_WWW=`

### 2. เลือกเวอร์ชัน

ที่ GitHub → **Actions → release** รอบล่าสุดของ `main` ต้องเป็นสีเขียว แปลว่า image พร้อมแล้ว จากนั้น

```sh
git fetch origin
git checkout --detach origin/main
git rev-parse HEAD     # sha ของเวอร์ชันล่าสุด ต้องตรงกับ commit ของรอบที่เป็นสีเขียว
```

### 3. Deploy

```sh
scripts/deploy.sh <sha>
```

สคริปต์จะตรวจค่าตั้ง โหลด image สร้างฐานข้อมูล แล้วรอจนเว็บใช้งานได้ บรรทัดสุดท้ายต้องเป็น `<sha> runs at https://dorm.example.com`

ถ้ามี `WARNING ... no valid certificate yet` เว็บรันแล้วแต่ยังไม่มี certificate ดู [ปัญหาที่พบบ่อย](#ปัญหาที่พบบ่อย)

### 4. ใส่ข้อมูลหอ

ฐานข้อมูลยังว่าง เลือกอย่างใดอย่างหนึ่ง:

```sh
# ข้อมูลตัวอย่าง พร้อมการจองจำลอง
dorm run --rm migrate node dist/cli.js seed --config seed/dorm.example.json --demo-activity
```

หรือข้อมูลของหอจริง ดู [ติดตั้งให้หอใหม่](#ติดตั้งให้หอใหม่)

ถ้าการเชื่อมต่อหลุดขณะ seed และไม่แน่ใจว่าสำเร็จไหม ให้เปิดหน้า `/rooms` ถ้าข้อมูลไม่ครบ ให้ [ล้างแล้ว seed ใหม่](#ล้างข้อมูลแล้ว-seed-ใหม่)

### 5. สร้างบัญชี admin

```sh
dorm exec api node dist/cli.js admin-create
```

ระบบจะถามอีเมล ชื่อ และรหัสผ่านอย่างน้อย 12 ตัว (ตอนพิมพ์รหัส หน้าจอจะไม่แสดงอะไร)

### 6. ตรวจว่าใช้ได้จริง

- [ ] `http://dorm.example.com` เปลี่ยนเป็น `https://` เอง และ browser ไม่เตือน
- [ ] `https://dorm.example.com/api/health` ได้ `"status":"ok"` และ `"jobs":"ok"`
- [ ] เปิด `/rooms` และหน้าห้องจากมือถือได้
- [ ] login ที่ `/login` แล้วเข้า `/admin` ได้
- [ ] ส่งอีเมลทดสอบจากหน้า Settings แล้วได้รับ
- [ ] `/robots.txt` เป็น `Disallow: /`
- [ ] จากคอมพิวเตอร์ของตัวเอง `nc -vz -w 5 dorm.example.com 5432` ต้อง**ต่อไม่ได้**
- [ ] ทำ [ตรวจ IP ของผู้เข้าชม](#ตรวจ-ip-ของผู้เข้าชม)
- [ ] ตั้งบริการ uptime monitor ให้เปิด `https://dorm.example.com/` และ `/api/health` ทุก 5 นาที และแจ้งเตือนเมื่อไม่ได้ 200

### ตรวจ IP ของผู้เข้าชม

ระบบจำกัดจำนวนครั้งตาม IP ถ้าทุกคนมี IP เดียวกัน คนหนึ่งจะทำให้คนอื่นถูกบล็อกด้วย ต้องตรวจทั้ง IPv4 และ IPv6

1. เปิด `https://dorm.example.com/api/check-me` จากมือถือที่ปิด Wi-Fi แล้วเปิดซ้ำจากคอมพิวเตอร์ที่ใช้อีกเครือข่าย (จะได้หน้า 404 ซึ่งถูกต้อง)
2. บน server ดู `remoteAddress`:

   ```sh
   dorm logs --no-log-prefix api | grep check-me
   ```

ต้องเป็น IP คนละค่า และเป็น IP จริงของแต่ละเครื่อง (เทียบกับเว็บที่บอก IP ของเรา) ถ้าขึ้นต้นด้วย `10.213.90.` หรือ `fd5e:` แปลว่าผิด อย่าเปิดใช้งานจริงจนกว่าจะแก้ ให้ตรวจว่า Docker เป็นเวอร์ชัน 27 ขึ้นไปและไม่มี proxy อื่นอยู่หน้า server ถ้าเครือข่ายทั้งสองไม่มี IPv6 ให้หาเครือข่ายที่มีมาทดสอบด้วย (เครือข่ายมือถือส่วนใหญ่มี)

## อัปเดตเป็นเวอร์ชันใหม่

```sh
cd /opt/tew-resident/repo
git fetch origin
git checkout --detach origin/main
git rev-parse HEAD
scripts/deploy.sh <sha>
```

รอบ release ของ sha นั้นใน GitHub Actions ต้องเป็นสีเขียวก่อน เว็บจะหยุดไม่กี่วินาทีถึงประมาณครึ่งนาทีระหว่างสลับเวอร์ชัน จึงควรทำช่วงที่คนน้อย

สิ่งที่สคริปต์ทำตามลำดับ:

1. ตรวจว่าเป็น server ที่ถูกเครื่องและค่าใน `.env` ครบ แล้วโหลด image (ถ้าไม่ผ่านจะหยุดโดยไม่เปลี่ยนอะไร)
2. สำเนาฐานข้อมูลไว้ที่ `backups/predeploy-<เวลา>.dump` และสำเนา `.env`
3. ปรับฐานข้อมูล (migrate) แล้วสลับไปเวอร์ชันใหม่
4. รอจนเว็บ ฐานข้อมูล และงานเบื้องหลังทำงาน

**ถ้าขั้นที่ 3–4 ไม่ผ่าน สคริปต์จะกลับไปเวอร์ชันเดิมพร้อม `.env` เดิมให้เอง** รวมถึงเมื่อกด Ctrl+C หรือ `ssh` หลุดกลางทาง

| Exit code | ความหมาย                                                         |
| --------- | --------------------------------------------------------------- |
| 0         | สำเร็จ                                                            |
| 1         | ไม่สำเร็จ และกลับไปเวอร์ชันเดิมแล้ว (ครั้งแรกไม่มีเวอร์ชันเดิม เว็บจึงยังไม่รัน) |
| 2         | ไม่เริ่ม เพราะตรวจพบปัญหาก่อน ไม่มีอะไรเปลี่ยน                            |
| 3         | ไม่สำเร็จ และกลับไปเวอร์ชันเดิมไม่ได้ เว็บอาจล่ม ดู log ที่สคริปต์บอกทันที        |

### แก้ค่าใน `.env`

แก้ `/opt/tew-resident/.env` แล้ว deploy sha เดิมซ้ำ ค่าใหม่มีผลหลังจากนั้น

```sh
scripts/deploy.sh "$(cat /opt/tew-resident/.deployed-tag)"
```

ถ้าค่าใหม่ใช้ไม่ได้ `.env` จะกลับเป็นค่าเดิม ส่วนไฟล์ที่เพิ่งแก้อยู่ที่ `.env.bak-<เวลา>` ตามที่สคริปต์บอก

## Rollback

ใช้เมื่อ deploy สำเร็จแล้วแต่พบปัญหาภายหลัง

```sh
cd /opt/tew-resident/repo
scripts/rollback.sh          # กลับไปเวอร์ชันก่อนหน้า
scripts/rollback.sh <sha>    # หรือเลือกจาก ls -t /opt/tew-resident/releases
```

- ฐานข้อมูลและ `.env` ไม่ถูกย้อน ข้อมูลที่ลูกค้ากรอกหลัง deploy ยังอยู่ครบ เวอร์ชันเก่าใช้กับฐานข้อมูลใหม่ได้ เพราะ migration ของระบบนี้เพิ่มอย่างเดียว
- service ที่เวอร์ชันเก่าไม่มีจะถูกหยุดและลบให้
- ถ้าเวอร์ชันเก่ารันไม่ได้ สคริปต์จะกลับมาเวอร์ชันปัจจุบันเอง

## Backup และ restore

> ตอนนี้มีเฉพาะสำเนาฐานข้อมูลก่อน deploy ซึ่ง**อยู่บน server เครื่องเดียวกันและไม่มีรูป** ถ้า server เสียจะหายทั้งหมด ต้องมี backup อัตโนมัตินอกเครื่องก่อนรับข้อมูลจริงของลูกค้า

### สำเนาฐานข้อมูลเอง

```sh
cd /opt/tew-resident
(umask 077; dorm exec -T db pg_dump -Fc -U tew tew_resident >backups/manual-$(date +%Y%m%d-%H%M).dump)
```

### Restore จากสำเนา

**ข้อมูลที่เกิดหลังเวลาของสำเนาจะหายจากเว็บ** ใช้เมื่อข้อมูลเสียหายเท่านั้น ถ้าแค่เวอร์ชันใหม่มีปัญหา ให้ใช้ [Rollback](#rollback)

```sh
cd /opt/tew-resident
ls -t backups                                     # เลือกไฟล์
dorm exec -T db createdb -U tew restored
dorm exec -T db pg_restore -U tew -d restored --exit-on-error <backups/<ไฟล์>.dump
```

ถ้ามี error ให้หยุดตรงนี้ เว็บยังใช้ฐานข้อมูลเดิมอยู่ ลบตัวที่ restore ไม่สำเร็จด้วย `dorm exec db dropdb -U tew restored` ถ้าไม่มี error ให้สลับ:

```sh
dorm stop api worker web
dorm exec -T db psql -U tew -d postgres -v ON_ERROR_STOP=1 \
  -c 'ALTER DATABASE tew_resident RENAME TO before_restore' \
  -c 'ALTER DATABASE restored RENAME TO tew_resident'
dorm run --rm migrate
dorm run --rm migrate rm -rf /data/uploads/databases
dorm start api worker web
```

บรรทัด `rm -rf` ลบแค่เครื่องหมายที่บอกว่าโฟลเดอร์รูปเป็นของฐานข้อมูลไหน ไม่ได้ลบรูป ฐานข้อมูลเดิมยังอยู่ในชื่อ `before_restore` เมื่อแน่ใจแล้วว่าไม่ใช้ ลบด้วย `dorm exec db dropdb -U tew before_restore`

## Secrets

รหัสลับทั้งหมดอยู่ใน `/opt/tew-resident/.env` บน server เท่านั้น (mode 600 อ่านได้เฉพาะ user `deploy`)

- ห้ามใส่ใน git, แชต, อีเมล หรือภาพหน้าจอ และเก็บสำเนาไว้ใน password manager
- อย่าใช้ `dorm config` ในที่ที่คนอื่นเห็นหน้าจอ เพราะพิมพ์รหัสทั้งหมด
- โฟลเดอร์ `backups/` มีข้อมูลส่วนตัวของลูกค้า ให้ดูแลเหมือนรหัสลับ

### เปลี่ยนรหัส

| ค่า                                           | วิธีเปลี่ยน                                                                                        |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `SMTP_URL`, `TURNSTILE_*`                    | สร้างค่าใหม่กับผู้ให้บริการ → แก้ `.env` → deploy sha เดิม → ยกเลิกค่าเก่า                                     |
| `AUTH_HMAC_KEY`                              | แก้ `.env` → deploy sha เดิม (รหัสในอีเมลที่ส่งไปแล้วจะใช้ไม่ได้)                                          |
| `POSTGRES_PASSWORD`                          | ดูด้านล่าง แก้ `.env` อย่างเดียวไม่พอ                                                                  |
| token ของ GHCR                               | สร้าง token ใหม่ → `docker login ghcr.io` → ลบ token เก่าใน GitHub                                  |

ฐานข้อมูลจำรหัสที่ตั้งครั้งแรก การเปลี่ยน `POSTGRES_PASSWORD` จึงต้องเปลี่ยนทั้งสองที่ เว็บจะใช้ไม่ได้ชั่วครู่ และอย่าแก้ค่าอื่นพร้อมกัน

```sh
openssl rand -hex 24                                  # รหัสใหม่
dorm exec db psql -U tew -d tew_resident -c '\password tew'   # วางรหัสใหม่ 2 ครั้ง
nano /opt/tew-resident/.env                           # ใส่รหัสเดียวกันที่ POSTGRES_PASSWORD
cp /opt/tew-resident/.env /opt/tew-resident/.env.deployed     # รหัสเก่าใช้ไม่ได้แล้ว ถอยกลับไปก็ไม่มีประโยชน์
cd /opt/tew-resident/repo && scripts/deploy.sh "$(cat /opt/tew-resident/.deployed-tag)"
```

## ติดตั้งให้หอใหม่

1 หอใช้ server, โดเมน และ `.env` ของตัวเอง ไม่ต้องแก้โค้ด

1. ทำ [เตรียม server](server-bootstrap.md) และ [Deploy ครั้งแรก](#deploy-ครั้งแรก) ขั้นที่ 1–3 ด้วยโดเมนของหอใหม่ สร้างรหัสลับ, Turnstile widget และบัญชีอีเมลใหม่ ไม่ใช้ร่วมกับหออื่น
2. เตรียมข้อมูลหอเป็นไฟล์ JSON โดยเริ่มจากตัวอย่าง:

   ```sh
   install -d -m 755 /opt/tew-resident/seed
   install -m 644 /opt/tew-resident/repo/apps/api/seed/dorm.example.json /opt/tew-resident/seed/dorm.json
   nano /opt/tew-resident/seed/dorm.json
   ```

   แก้ข้อมูลหอ (ชื่อ ที่อยู่ เบอร์โทร) ประเภทห้องและราคา ชั้น และช่วงเลขห้อง ดูอีกตัวอย่างที่ไม่ใช่ 5 ชั้น ชั้นละ 10 ห้องได้ที่ `apps/api/seed/dorm.alt.json`

3. โหลดข้อมูล **ครั้งเดียว**:

   ```sh
   dorm run --rm -v /opt/tew-resident/seed:/seed:ro migrate node dist/cli.js seed --config /seed/dorm.json
   ```

   ถ้าไฟล์ผิด คำสั่งจะบอกตำแหน่งและไม่บันทึกอะไร ถ้ามีข้อมูลหออยู่แล้วจะไม่ยอมเขียนทับ

4. ทำขั้นที่ 5–6 ของ [Deploy ครั้งแรก](#deploy-ครั้งแรก)

หลังจากนั้นแก้ทุกอย่างผ่านหน้าเว็บ: ข้อมูลหอที่ `/admin/settings` และห้องที่ `/admin/rooms`

### ล้างข้อมูลแล้ว seed ใหม่

**ลบข้อมูลและรูปทั้งหมด กู้คืนไม่ได้** ใช้ก่อนเปิดใช้งานจริงเท่านั้น

```sh
dorm stop api worker web
dorm exec db dropdb -U tew tew_resident
dorm exec db createdb -U tew tew_resident
dorm run --rm migrate find /data/uploads -mindepth 1 -delete
dorm run --rm migrate
```

แล้ว seed อีกครั้ง ตามด้วย `dorm start api worker web` และสร้างบัญชี admin ใหม่

## Google Search Console

ทำให้ห้องของหอขึ้นใน Google และเห็นว่า Google เก็บหน้าไหนไปแล้ว

**ตอนนี้ (ก่อนเปิดใช้งานจริง):** ยืนยันโดเมน

1. เปิด <https://search.google.com/search-console> แล้วเพิ่ม property แบบ **Domain** ใส่ `dorm.example.com`
2. Google จะให้ข้อความ `google-site-verification=…` นำไปเพิ่มใน DNS เป็น record ชนิด **TXT** ของโดเมน
3. รอ DNS เปลี่ยน แล้วกด Verify ห้ามลบ TXT นี้ภายหลัง

**ตอนเปิดใช้งานจริง (go-live):** เมื่อข้อมูลหอเป็นของจริงทั้งหมดแล้ว

1. ตั้ง `SITE_INDEXABLE=true` ใน `.env` แล้ว [deploy sha เดิม](#แก้ค่าใน-env)
2. ตรวจว่า `https://dorm.example.com/robots.txt` ไม่ใช่ `Disallow: /` ทั้งเว็บแล้ว และ `/sitemap.xml` มีห้องจริงครบ
3. ใน Search Console → **Sitemaps** ส่ง `https://dorm.example.com/sitemap.xml`

Google อาจใช้เวลาหลายวันหรือนานกว่านั้นกว่าจะแสดงผล และไม่รับประกันว่าจะเก็บทุกหน้า

## Google Business Profile

ทำให้หอขึ้นใน Google Maps พร้อมลิงก์มาที่เว็บ ทำหลังเปิดใช้งานจริง

1. เปิด <https://www.google.com/business/> เพิ่มหรือขอสิทธิ์ดูแลหอ แล้วยืนยันตามวิธีที่ Google ให้
2. ใส่ **Website** เป็น `https://dorm.example.com`
3. ตรวจให้ **ชื่อ ที่อยู่ และเบอร์โทร ตรงกันทุกตัวอักษร** กับข้อมูลใน `/admin/settings` ซึ่งเว็บส่งให้ Google ในรูปแบบ JSON-LD
4. ตรวจ JSON-LD ของหน้าแรกได้ที่ <https://validator.schema.org> โดยวาง URL ของเว็บ ต้องไม่มี error

ถ้าเปลี่ยนเบอร์หรือที่อยู่ภายหลัง ให้แก้ทั้งสองที่

## คำสั่งที่ใช้บ่อย

```sh
dorm ps                                             # อะไรรันอยู่บ้าง
dorm logs --tail 100 -f api                         # ดู log (api, worker, web, caddy, db) ออกด้วย Ctrl+C
dorm restart worker                                 # restart ทีละตัว
dorm exec worker node dist/cli.js jobs run dispatch  # ส่งอีเมลที่ค้างทันที
df -h /                                             # พื้นที่ disk เหลือเท่าไร
docker stats --no-stream                            # หน่วยความจำที่แต่ละตัวใช้
```

อย่าใช้ `dorm up` หรือ `dorm down` เอง ให้ใช้ `scripts/deploy.sh` เพราะมีการตรวจและสำเนาข้อมูลก่อนเสมอ

## ปัญหาที่พบบ่อย

| อาการ                                               | สาเหตุและวิธีแก้                                                                                                                                                                                 |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `refused ... there is no directory`                 | ไม่ได้อยู่บน server หรือยังไม่ได้ทำ [เตรียม server](server-bootstrap.md)                                                                                                                             |
| `refused ... fill in the CHANGE_ME`                 | ยังกรอก `.env` ไม่ครบ ชื่อที่ขาดอยู่ท้ายข้อความ                                                                                                                                                          |
| `refused ... Another stack uses the project`        | เครื่องนี้มีระบบอื่นใช้ชื่อเดียวกัน อย่าลบ container นั้นจนกว่าจะรู้ว่าเป็นของใคร                                                                                                                                 |
| `refused ... the images could not be downloaded`    | รอบ release ใน GitHub Actions ยังไม่เสร็จ, sha ผิด หรือ token ของ GHCR หมดอายุ (`docker login ghcr.io` ใหม่)                                                                                           |
| `refused ... another deployment is running`         | มี deploy อื่นทำงานอยู่ ถ้าแน่ใจว่าไม่มี ให้ลบโฟลเดอร์ `.deploy-lock` ตามที่ข้อความบอก                                                                                                                          |
| `FAILED (75): migrating the database`               | มีงานอื่นใช้ฐานข้อมูลนาน สคริปต์ลองซ้ำให้แล้ว 5 ครั้ง รอสักครู่แล้ว deploy ใหม่ได้ ไม่มีข้อมูลเสียหาย                                                                                                                 |
| `WARNING ... no valid certificate yet`              | ตรวจว่า DNS ชี้มาที่ server (รวม `AAAA`) และ port 80, 443 เปิด แล้วดู `dorm logs caddy` Caddy ลองใหม่เอง อย่า deploy ซ้ำหลายรอบ เพราะ Let's Encrypt จำกัดจำนวนครั้ง                                          |
| login แล้วกลับมาหน้า login เดิม                          | เปิดเว็บด้วยที่อยู่ที่ไม่ใช่ `https://<DOMAIN>` หรือมี proxy อื่นคั่นหน้า Caddy cookie ใช้ได้กับ https เท่านั้น                                                                                                      |
| ผู้ใช้หลายคนได้ "ลองใหม่ภายหลัง" พร้อมกัน                      | ระบบเห็นทุกคนเป็น IP เดียวกัน ทำ [ตรวจ IP ของผู้เข้าชม](#ตรวจ-ip-ของผู้เข้าชม)                                                                                                                              |
| `password authentication failed` หลังแก้ `.env`        | แก้ `POSTGRES_PASSWORD` อย่างเดียว ดู [เปลี่ยนรหัส](#เปลี่ยนรหัส)                                                                                                                                       |
| `/api/health` เป็น `"jobs":"stale"`                   | worker ไม่ทำงาน ดู `dorm logs --tail 100 worker` แล้ว `dorm restart worker`                                                                                                                       |
| อัปโหลดรูปไม่ได้ (413)                                   | ไฟล์ใหญ่เกิน 5 MB ให้ย่อรูปก่อน                                                                                                                                                                      |
| `Pool overlaps with other one on this address space` | network ของ container ชนกับของเดิม ตั้ง `STACK_NET` (และ `STACK_NET6`) ใน `.env` เป็นค่าอื่น                                                                                                               |
