# คู่มือ deploy

สำหรับคนที่ไม่เคย deploy มาก่อน ทำตามลำดับได้เลย ตัวอย่างทั้งหมดใช้โดเมนสมมติ `dorm.example.com`

- ครั้งแรก: [เตรียมของ](#สิ่งที่ต้องมีก่อนเริ่ม) → [เตรียม server](server-bootstrap.md) → [Deploy ครั้งแรก](#deploy-ครั้งแรก)
- ก่อนเปิดใช้งานจริง: [ทำให้อีเมลเข้ากล่องจดหมาย](email-deliverability.md) → [Checklist ก่อนเปิดใช้งานจริง](go-live-checklist.md)
- เว็บรันอยู่แล้ว: [อัปเดต](#อัปเดตเป็นเวอร์ชันใหม่) · [Rollback](#rollback) · [Backup และ restore](#backup-และ-restore) · [ปัญหาที่พบบ่อย](#ปัญหาที่พบบ่อย)

## ภาพรวมระบบ

ทุกอย่างรันด้วย Docker บน server เครื่องเดียว 1 เครื่องต่อ 1 หอ

```
อินเทอร์เน็ต ── 80, 443 ──> caddy (HTTPS)
                             ├─ /api, /media ──> api ──┬──> db (PostgreSQL)
                             └─ หน้าอื่นทั้งหมด ──> web ──┘
                            worker (งานเบื้องหลังและอีเมล) ──> db, บริการอีเมล
                            backup (ทุกวัน 02:00) ──> bucket นอก server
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
| บริการส่งอีเมลแบบ SMTP  | ส่งรหัสยืนยันและแจ้งเตือน ต้องยืนยันโดเมนกับผู้ให้บริการก่อน ดู [คู่มืออีเมล](email-deliverability.md) ถ้าไม่มี ระบบไม่ start             |
| บัญชี Cloudflare      | สร้าง Turnstile widget กันบอท (hostname = โดเมนของหอ) จะได้ site key และ secret key ไม่ต้องย้าย DNS ไป Cloudflare ดู [Turnstile](email-deliverability.md#turnstile) |
| Bucket แบบ S3-compatible | เก็บ backup ทุกวัน ใช้คนละผู้ให้บริการกับ server ดู [Backup และ restore](#backup-และ-restore) เว็บทดลองที่ไม่มีข้อมูลจริงยังไม่ต้องมีก็ได้ |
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

- หัวข้อ `Backup` ในไฟล์: ทำตาม [ตั้งค่า backup](#ตั้งค่า-backup) หรือถ้าเป็นเว็บทดลองที่ไม่มีข้อมูลจริง ให้ลบค่าหลัง `=` ของ 4 บรรทัดนั้น (`RESTIC_*`, `AWS_*`) ระบบจะรันได้และเตือนทุกครั้งที่ deploy ว่าไม่มี backup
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
- [ ] ถ้ามีข้อมูลจริง: `dorm exec backup backup.sh` จบด้วย `done` และทำ [ซ้อม restore](#ซ้อม-restore) ผ่าน
- [ ] ตั้ง [การเฝ้าดูพื้นที่ disk](#เฝ้าดูพื้นที่-disk)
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

1. ตรวจว่าเป็น server ที่ถูกเครื่อง ค่าใน `.env` ครบ และ disk ว่างพอ (อย่างน้อย 2 GB) แล้วโหลด image (ถ้าไม่ผ่านจะหยุดโดยไม่เปลี่ยนอะไร)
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

### Rollback ไปเวอร์ชันที่ไม่มี worker

**ใช้หัวข้อนี้เฉพาะเมื่อ server นี้เคย deploy เวอร์ชันที่ไม่มี worker มาก่อนจริง ๆ** ถ้าเวอร์ชันแรกที่ deploy มี worker อยู่แล้ว ให้ข้ามไป

เวอร์ชันของ Phase 1 มีแค่หน้าเว็บสาธารณะ ไม่มี worker, การจองผ่านเว็บ, การ login และหลังบ้าน ถ้าต้องถอยจาก Phase 2 ไป Phase 1:

1. `scripts/rollback.sh <sha ของ Phase 1>` worker จะถูกหยุดและลบให้ การจองทั้งหมดยังอยู่ และ `/rooms` ยังแสดงสถานะห้องตามการจองเดิม
2. ตรวจว่า `dorm ps -a` ไม่มี `worker` และเปิด `/rooms` ดูว่าห้องที่จองแล้วไม่ขึ้นว่าว่าง
3. ระหว่างนี้**ไม่มีอีเมล ไม่มีการแจ้งเตือน** และไม่มี backup ถ้าเวอร์ชันนั้นไม่มี service `backup` สคริปต์จะเตือน ให้กลับมาเวอร์ชันใหม่โดยเร็ว
4. ไม่มีใครลบคำขอที่ผู้จองไม่ได้ยืนยันอีเมล ซึ่งมีชื่อและเบอร์โทร ปกติ worker ลบให้หลัง 24 ชั่วโมง ให้สั่งด้วยเวอร์ชันใหม่**วันละครั้ง**จนกว่า worker จะกลับมา:

   ```sh
   cd /opt/tew-resident
   NEW=<sha ของ Phase 2>
   IMAGE_TAG=$NEW docker compose -p tew-resident --env-file .env -f releases/$NEW/compose.prod.yaml \
     run --rm --no-deps migrate node dist/cli.js jobs run verification-sweep
   ```

   ต้องจบด้วย `verification-sweep: ok` คำสั่งนี้ไม่เปลี่ยนเวอร์ชันของเว็บ

กลับมา Phase 2 ด้วย `scripts/deploy.sh <sha>` worker จะส่งอีเมลที่ค้างและทำงานที่พลาดไปต่อเอง

## Backup และ restore

service `backup` ทำงานเองทุกวันเวลา **02:00 เวลาไทย** ไม่ว่า server จะตั้งเขตเวลาไว้อย่างไร

1. สำเนาฐานข้อมูล พร้อมจำนวนแถวของทุกตาราง และอ่านสำเนากลับมาตรวจว่าครบ
2. เข้ารหัส แล้วส่งฐานข้อมูลและรูปทั้งหมดไปที่ bucket นอก server ด้วยโปรแกรม restic
3. ลบของเก่า เหลือรายวัน 14 ชุด รายสัปดาห์ 8 ชุด และรายเดือน 6 ชุด
4. ทุกวันอาทิตย์ ตรวจว่า backup ใน bucket ไม่เสีย
5. เมื่อสำเร็จทุกขั้นเท่านั้น จึงแจ้งบริการเฝ้าดู (heartbeat)

ถ้าไม่สำเร็จ หรือ server ปิดอยู่ตอน 02:00 ระบบลองใหม่ทุกชั่วโมงจนกว่าจะสำเร็จ

**ข้อมูลที่กรอกหลัง backup ล่าสุดจะหายถ้า server เสีย** คือไม่เกินประมาณ 1 วัน รูปที่อัปโหลดระหว่าง backup อาจติดไปโดยไม่มีข้อมูลอ้างถึง ซึ่งไม่มีผลอะไร ถ้ามีรูปถูกลบระหว่างนั้น ระบบทำ backup รอบนั้นใหม่ให้เอง

### ตั้งค่า backup

1. สร้าง bucket แบบ S3-compatible 1 ถัง สำหรับหอนี้เท่านั้น เลือก**ผู้ให้บริการคนละเจ้ากับ server** (เช่น Backblaze B2 ตรวจราคาและเงื่อนไขที่เว็บของเขาก่อน) และต้องเป็น bucket แบบ private
2. สร้าง key ที่อ่าน เขียน และลบไฟล์ได้ใน bucket นี้เท่านั้น แล้วทำ [กันไม่ให้ใครลบ backup](#กันไม่ให้ใครลบ-backup)
3. สร้างรหัสเข้ารหัสด้วย `openssl rand -hex 32`
4. **เก็บรหัสในข้อ 3 ไว้นอก server เดี๋ยวนี้** ใน password manager และอีกหนึ่งที่ที่เจ้าของหอเปิดได้ พร้อมชื่อ bucket และ key

   > **ถ้า `RESTIC_PASSWORD` หาย backup ทั้งหมดเปิดไม่ได้อีกเลย** ผู้ให้บริการ bucket หรือใครก็ช่วยไม่ได้ และถ้ารหัสนี้อยู่บน server ที่เดียว วันที่ server เสียก็หายไปพร้อมกัน

5. ใส่ใน `/opt/tew-resident/.env` แล้ว [deploy sha เดิม](#แก้ค่าใน-env)

   | ค่า                                             | ใส่อะไร                                                                        |
   | ---------------------------------------------- | ---------------------------------------------------------------------------- |
   | `RESTIC_REPOSITORY`                            | `s3:https://<endpoint ของผู้ให้บริการ>/<ชื่อ bucket>`                               |
   | `RESTIC_PASSWORD`                              | รหัสในข้อ 3 อย่าเปลี่ยนภายหลัง                                                     |
   | `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`   | key ในข้อ 2 (ใช้ชื่อนี้กับทุกเจ้า ไม่ใช่เฉพาะ AWS)                                     |
   | `BACKUP_HEARTBEAT_URL`                         | ที่อยู่จากบริการ heartbeat ดูด้านล่าง ไม่บังคับ แต่ควรมี                                 |

6. ทำ backup ครั้งแรกทันที แล้ว[ซ้อม restore](#ซ้อม-restore):

   ```sh
   dorm exec backup backup.sh
   ```

   บรรทัดสุดท้ายต้องเป็น `backup: done in ...`

ถ้าไม่ตั้งค่าเลย เว็บรันได้ แต่ทุกครั้งที่ deploy จะมี `WARNING: THERE IS NO BACKUP OF THIS SITE` และ `dorm ps` แสดง `backup` เป็น `unhealthy` ถ้าตั้งไม่ครบ หรือเปิด `SITE_INDEXABLE=true` โดยไม่มี backup ระบบจะไม่ยอม deploy **อย่ารับข้อมูลจริงของลูกค้าก่อนมี backup**

### กันไม่ให้ใครลบ backup

key ของ bucket อยู่บน server ถ้ามีคนเจาะ server ได้ เขาใช้ key นี้ลบ backup ทั้งหมดได้ด้วย จึงต้องให้ bucket เก็บของที่ถูกลบไว้**อย่างน้อย 30 วัน** ชื่อเมนูและความสามารถต่างกันในแต่ละเจ้า ให้อ่านคู่มือของผู้ให้บริการก่อน:

1. เปิด **versioning** ของ bucket ให้ไฟล์ที่ถูกลบหรือเขียนทับยังเก็บเวอร์ชันเก่าไว้อย่างน้อย 30 วันแล้วค่อยลบจริง หรือเปิด **object lock** 30 วัน
2. key ที่อยู่บน server ต้อง**เปลี่ยนการตั้งค่านี้ไม่ได้ และลบเวอร์ชันเก่าไม่ได้** ถ้าผู้ให้บริการแยกสิทธิ์สองอย่างนี้ออกจากการลบไฟล์ธรรมดาไม่ได้ ให้ถามผู้ให้บริการหรือเลือกเจ้าอื่น
3. บัญชีของผู้ให้บริการ (ไม่ใช่ key) ต้องเปิดการยืนยันตัวตนสองชั้น และห้ามเก็บรหัสไว้บน server

ระบบต้องลบไฟล์ใน bucket ได้ตามปกติ เพราะลบ backup เก่าด้วย `forget --prune` ทุกคืน หลังตั้งค่าแล้วให้ลองจริง:

```sh
dorm exec backup backup.sh                          # ต้องจบด้วย backup: done in ...
dorm run --rm -e TMPDIR=/tmp restore restic check  # ต้องจบด้วย no errors were found
```

ถ้าขึ้น `old snapshots could not be removed` แปลว่าการตั้งค่านี้ห้ามลบไปด้วย ให้แก้ก่อนใช้งานจริง backup ที่ลบแล้วจะยังอยู่ใน bucket ต่ออีก 30 วัน ค่าเก็บไฟล์จึงสูงขึ้นเล็กน้อย และต้องนับเวลานี้ตอนตอบคำถามเรื่อง [ความเป็นส่วนตัว](go-live-checklist.md#3-ความเป็นส่วนตัว-pdpa)

### รู้ได้อย่างไรว่า backup ยังทำงาน

- **Heartbeat (แนะนำ):** สมัครบริการเฝ้าดูงานตามเวลา (cron monitoring) ตั้งให้รอสัญญาณทุก 1 วัน และเผื่อเวลา 3 ชั่วโมง นำ URL ที่ได้ไปใส่ใน `BACKUP_HEARTBEAT_URL` วันไหนไม่มีสัญญาณ บริการจะส่งอีเมลหาเรา แม้ server ดับไปแล้วก็รู้ URL นี้เป็นความลับ
- **ดูเอง:**

  ```sh
  dorm exec backup backup.sh --status   # backup ล่าสุดเมื่อไร
  dorm ps                               # backup ต้องเป็น healthy
  dorm logs --tail 50 backup            # สาเหตุ ถ้าไม่สำเร็จ
  ```

  `unhealthy` แปลว่าไม่มี backup ที่สำเร็จมาเกิน 26 ชั่วโมง

`WARNING: ... picture files are in the database but not on the server` แปลว่ามีรูปหายจาก server อยู่ก่อนแล้ว ส่วนอื่น backup ครบ

### ซ้อม restore

backup ที่ไม่เคยลอง restore คือ backup ที่ยังไม่รู้ว่าใช้ได้ ให้ซ้อมก่อนเปิดใช้งานจริง แล้วเดือนละครั้ง เว็บไม่หยุดและไม่เปลี่ยน

```sh
cd /opt/tew-resident/repo
git checkout --detach "$(cat /opt/tew-resident/.deployed-tag)"   # ให้สคริปต์ตรงกับเวอร์ชันที่รันอยู่
deploy/backup/restore.sh latest --with-uploads --target-db rehearsal
dorm exec db dropdb -U tew rehearsal
```

ต้องเห็น `rows, as in the backup`, `picture files are there` และ `the backup works` ต้องมีพื้นที่ disk ว่างพอสำหรับข้อมูลอีกหนึ่งชุด ถ้าไม่พอ คำสั่งจะหยุดเอง

### Restore จาก backup

**ข้อมูลที่เกิดหลังเวลาของ backup จะหายจากเว็บ** ใช้เมื่อข้อมูลเสียหายเท่านั้น ถ้าแค่เวอร์ชันใหม่มีปัญหา ให้ใช้ [Rollback](#rollback)

ก่อนเริ่ม ให้ clone อยู่ที่ sha ของเวอร์ชันที่รันอยู่เสมอ (บรรทัดที่สอง) เพราะสคริปต์กับ image ต้องเป็นเวอร์ชันเดียวกัน

```sh
cd /opt/tew-resident/repo
git checkout --detach "$(cat /opt/tew-resident/.deployed-tag)"
deploy/backup/restore.sh --list                    # มี backup วันไหนบ้าง
deploy/backup/restore.sh latest --with-uploads     # ชุดล่าสุด หรือใส่รหัสในช่อง ID แทน latest
```

สิ่งที่เกิดขึ้น:

1. ระหว่างที่เว็บยังรันอยู่ สคริปต์ restore ลง**ฐานข้อมูลใหม่** เทียบจำนวนแถวทุกตาราง ตรวจว่ารูปครบ และปรับให้เข้ากับเวอร์ชันที่รันอยู่ (backup จากเวอร์ชันเก่าจึงใช้ได้)
2. สคริปต์ถามให้พิมพ์ชื่อโดเมนเพื่อยืนยัน อ่านคำเตือนก่อน พิมพ์อย่างอื่นคือยกเลิก ถ้ามี `EMAILS GO OUT AS SOON AS THE SITE RUNS` ดู[อีเมลหลัง restore](#อีเมลหลัง-restore)
3. เว็บหยุดประมาณครึ่งนาที สลับฐานข้อมูล แล้วกลับมาเอง

- **ถ้าไม่สำเร็จที่ขั้นไหน หรือกด Ctrl+C เว็บจะกลับไปใช้ข้อมูลเดิม** ข้อความสุดท้ายคือ `NOT RESTORED` ความหมายของ exit code เหมือน [deploy](#อัปเดตเป็นเวอร์ชันใหม่)
- ถ้าขึ้น `going back failed too` (exit code 3) ข้อมูลเดิมอาจอยู่ใน `before_restore_<เวลา>` ให้รัน `deploy/backup/restore.sh --switch-to before_restore_<เวลา>` ตามที่สคริปต์บอก ถ้าตอบว่า `there is no database` แปลว่าเว็บยังใช้ฐานข้อมูลเดิมอยู่
- ไม่ใส่ `--with-uploads` คือคืนเฉพาะฐานข้อมูล ถ้ามีรูปที่หายไป สคริปต์จะบอกก่อนถามยืนยัน
- รูปที่มีอยู่ไม่ถูกลบ มีแต่เติมรูปที่ขาด
- ข้อมูลก่อน restore ยังอยู่ในชื่อ `before_restore_<เวลา>` ถ้าเลือกผิดชุด ให้สลับกลับ:

  ```sh
  deploy/backup/restore.sh --switch-to before_restore_<เวลา>
  ```

- ตรวจเว็บแล้วแน่ใจว่าไม่ใช้ข้อมูลเดิมอีก (รูปและข้อมูลถูกต้อง) ให้ลบเพื่อคืนพื้นที่ คำสั่งนี้ลบ `databases/` ในโฟลเดอร์รูปด้วย งานเก็บกวาดของ worker จึงกลับมาลบรูปที่ไม่มีใครใช้ได้ ก่อนหน้านั้นมันเก็บรูปไว้ทั้งหมดเผื่อต้องสลับกลับ:

  ```sh
  deploy/backup/restore.sh --finish
  ```

#### อีเมลหลัง restore

ฐานข้อมูลเก่าไม่รู้ว่าเกิดอะไรขึ้นหลังวันที่ backup พอเว็บกลับมารัน worker จะทำงานที่ค้างใน backup **ทันที**:

- การจองที่หมดเวลาชำระแล้วจะหมดอายุ ห้องกลับมาว่าง และผู้จองได้อีเมล แม้ความจริงหอจะอนุมัติไปแล้วหลังวันที่ backup
- อีเมลที่ยังไม่ได้ส่งตอนทำ backup จะถูกส่ง บางคนอาจได้ซ้ำ

สคริปต์บอกจำนวนทั้งสองอย่างก่อนให้ยืนยัน ถ้ามีหลายรายการ ให้จดรายชื่อผู้จองที่หน้า `/admin/bookings` ก่อนพิมพ์ยืนยัน แล้วหลัง restore ให้โทรแจ้งและแก้การจองให้ตรงความจริง

### Server เสียทั้งเครื่อง

ต้องมี `RESTIC_REPOSITORY`, `RESTIC_PASSWORD` และ key ของ bucket ที่เก็บไว้นอก server

1. ทำ [เตรียม server](server-bootstrap.md) บนเครื่องใหม่ แล้วชี้ DNS มาที่เครื่องใหม่
2. ทำ [Deploy ครั้งแรก](#deploy-ครั้งแรก) ขั้นที่ 1–3 ใส่ค่า backup **ชุดเดิม** ส่วน `POSTGRES_PASSWORD` และ `AUTH_HMAC_KEY` สร้างใหม่ได้ เว็บจะยังว่างอยู่ และจะมีคำเตือนว่า `Restore the last one first` ซึ่งถูกต้อง ระบบจะไม่เอาฐานข้อมูลว่างไปทับ backup เดิม
3. **ไม่ต้อง seed** ให้ restore:

   ```sh
   deploy/backup/restore.sh latest --with-uploads
   ```

4. ตรวจตาม [ตรวจว่าใช้ได้จริง](#6-ตรวจว่าใช้ได้จริง) บัญชี admin เดิมใช้ได้เลย
5. `dorm exec backup backup.sh` แล้วเมื่อแน่ใจ `deploy/backup/restore.sh --finish`

### Restore จากสำเนา

`scripts/deploy.sh` สำเนาฐานข้อมูลไว้ที่ `/opt/tew-resident/backups` ก่อน deploy ทุกครั้ง ไฟล์เหล่านี้อยู่บน server เครื่องเดียวกันและ**ไม่มีรูป** จึงใช้แทน backup ไม่ได้

ในไฟล์มีข้อมูลส่วนตัวของลูกค้า สคริปต์จึงเก็บแค่ 10 ไฟล์ล่าสุด และลบไฟล์ที่เก่ากว่า 30 วัน รวมถึง `manual-*` ที่ทำเอง ยกเว้นไฟล์ล่าสุดหนึ่งไฟล์ กับไฟล์ที่เวอร์ชันก่อนหน้าต้องใช้ การลบเกิดทุกครั้งที่ deploy หรือ rollback ให้ตั้งให้ลบทุกวันด้วย โดยรัน `crontab -e` ด้วย user `deploy` แล้วเพิ่มบรรทัดนี้:

```
30 4 * * * /opt/tew-resident/repo/scripts/deploy.sh --prune
```

```sh
ls -t /opt/tew-resident/backups
deploy/backup/restore.sh --from-file /opt/tew-resident/backups/predeploy-<เวลา>.dump
```

ขั้นตอนและการยืนยันเหมือนด้านบน ถ้าต้องการสำเนาเองก่อนทำอะไรเสี่ยง:

```sh
(umask 077; dorm exec -T db pg_dump -Fc -U tew tew_resident >/opt/tew-resident/backups/manual-$(date +%Y%m%d-%H%M).dump)
```

### เฝ้าดูพื้นที่ disk

ถ้า disk เต็ม ฐานข้อมูลจะหยุด รูปที่อัปโหลดคือส่วนที่โตเรื่อย ๆ ให้ตั้งการแจ้งเตือนเมื่อใช้**เกิน 80%** เลือกอย่างใดอย่างหนึ่ง:

- ถ้าหน้าเว็บของผู้ให้บริการ server ตั้งการแจ้งเตือน disk ได้ ให้ตั้งที่ 80%
- หรือสร้าง heartbeat **อีกตัว** (คนละ URL กับ backup) ที่รอสัญญาณทุก 1 ชั่วโมง URL เป็นความลับ จึงเก็บในไฟล์ที่อ่านได้คนเดียว ไม่ใส่ในคำสั่ง:

  ```sh
  install -m 600 /dev/null /opt/tew-resident/.disk-heartbeat
  nano /opt/tew-resident/.disk-heartbeat
  ```

  ใส่บรรทัดเดียว: `url = "<URL ของ heartbeat>"` แล้วรัน `crontab -e` ด้วย user `deploy` เพิ่มบรรทัดนี้ เมื่อ disk ใช้ถึง 80% สัญญาณจะหยุดและบริการจะส่งอีเมล:

  ```
  */30 * * * * [ "$(df --output=pcent / | tr -dc 0-9)" -lt 80 ] && curl -fsS -m 10 -o /dev/null -K /opt/tew-resident/.disk-heartbeat
  ```

ถ้าที่ว่างไม่พอ `deploy.sh` และ `backup.sh` จะไม่เริ่ม และบอกว่าขาดเท่าไร ทุกครั้งที่ backup เสร็จ log จะมี `WARNING: the disk of the server is ...% full` ด้วยถ้าถึง 80%

เมื่อใช้เกิน 80%:

```sh
df -h /
docker system df                          # อะไรใช้พื้นที่
deploy/backup/restore.sh --finish         # ข้อมูลเก่าที่ restore เก็บไว้ (ถามยืนยันก่อนลบ)
docker image prune -a                     # image ที่ไม่มี container ใช้ โหลดใหม่ได้
```

ถ้ายังไม่พอ ให้เพิ่ม disk กับผู้ให้บริการ **ห้ามใช้** `docker volume prune` หรือ `docker system prune --volumes`

## Secrets

รหัสลับทั้งหมดอยู่ใน `/opt/tew-resident/.env` บน server เท่านั้น (mode 600 อ่านได้เฉพาะ user `deploy`)

- ห้ามใส่ใน git, แชต, อีเมล หรือภาพหน้าจอ และเก็บสำเนาไว้ใน password manager โดยเฉพาะ `RESTIC_PASSWORD` ซึ่งถ้าหาย backup ทั้งหมดใช้ไม่ได้
- อย่าใช้ `dorm config` ในที่ที่คนอื่นเห็นหน้าจอ เพราะพิมพ์รหัสทั้งหมด
- โฟลเดอร์ `backups/` มีข้อมูลส่วนตัวของลูกค้า ให้ดูแลเหมือนรหัสลับ

### เปลี่ยนรหัส

| ค่า                                           | วิธีเปลี่ยน                                                                                        |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `SMTP_URL`, `TURNSTILE_*`                    | สร้างค่าใหม่กับผู้ให้บริการ → แก้ `.env` → deploy sha เดิม → ยกเลิกค่าเก่า                                     |
| `AUTH_HMAC_KEY`                              | แก้ `.env` → deploy sha เดิม (รหัสในอีเมลที่ส่งไปแล้วจะใช้ไม่ได้)                                          |
| `AWS_*` ของ backup                            | สร้าง key ใหม่ → แก้ `.env` → deploy sha เดิม → ลบ key เก่า                                            |
| `RESTIC_PASSWORD`                            | อย่าเปลี่ยน ค่าใหม่เปิด backup เดิมไม่ได้                                                                  |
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

## เปลี่ยน Debian ของ PostgreSQL

ผู้พัฒนาอ่านหัวข้อนี้ก่อนแก้ `postgres:17-trixie` ใน `compose.yaml`, `deploy/compose.prod.yaml` และ `.github/workflows/ci.yml` (ต้องเหมือนกันทั้งสามที่) ถ้าไม่ได้แก้ ให้ข้ามไป

ลำดับของตัวอักษรมาจาก library ของ Debian ถ้า Debian เปลี่ยน index เดิมอาจเรียงผิด ค้นหาไม่เจอ หรือยอมให้ข้อมูลซ้ำ โดยไม่มี error มีแค่ `WARNING: database "tew_resident" has a collation version mismatch` ใน `dorm logs db` หลัง deploy เวอร์ชันที่เปลี่ยน ให้ทำในช่วงที่คนน้อย:

```sh
dorm stop api worker web
dorm exec db psql -U tew -d tew_resident -c 'REINDEX DATABASE tew_resident'
dorm exec db psql -U tew -d tew_resident -c 'ALTER DATABASE tew_resident REFRESH COLLATION VERSION'
dorm start api worker web
```

ถ้า `REINDEX` บอกว่ามีข้อมูลซ้ำ อย่าทำบรรทัดถัดไป ให้แก้ข้อมูลที่ซ้ำก่อน ส่วนการเปลี่ยนเลขหลัก (17 เป็น 18) ทำแบบนี้ไม่ได้ ต้องย้ายข้อมูลด้วย dump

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

### ล้างข้อมูลตัวอย่างก่อนเปิดจริง

ใช้**ครั้งเดียว** เมื่อลองระบบกับข้อมูลตัวอย่างเสร็จแล้วและจะใส่ข้อมูลจริง ต้อง [ตั้งค่า backup](#ตั้งค่า-backup) ก่อน เพราะสคริปต์สำเนาข้อมูลไว้ก่อนลบเสมอ

```sh
cd /opt/tew-resident/repo
git checkout --detach "$(cat /opt/tew-resident/.deployed-tag)"   # ให้สคริปต์ตรงกับเวอร์ชันที่รันอยู่
scripts/reset-to-empty.sh
```

สคริปต์จะแสดงว่ามีอะไรจะถูกลบ แล้วให้พิมพ์โดเมนของเว็บเพื่อยืนยัน พิมพ์อย่างอื่นคือยกเลิก เว็บจะหยุดประมาณหนึ่งนาที

| ลบ                                                                | เก็บไว้                                            |
| ----------------------------------------------------------------- | ------------------------------------------------ |
| ชั้น ห้อง ประเภทห้อง และรูปของห้อง                                        | ข้อมูลหอและกติกาใน `/admin/settings`                 |
| สิ่งอำนวยความสะดวก ป้ายของห้อง สถานที่ใกล้หอ ค่าใช้จ่าย และรูปหน้าแรก               | ข้อมูลรับเงินและ QR                                  |
| การจอง นัดดูห้อง ผู้อาศัย คำขอที่ยังไม่ยืนยัน รายชื่อที่บล็อก แจ้งเตือน และประวัติ            | วันเวลาที่รับนัดและวันหยุด                              |
| **ทุกบัญชี รวมถึง admin**                                             | ไฟล์รูปบน disk (worker ลบไฟล์ที่ไม่มีใครใช้ให้ภายหลัง)       |

- ถ้า backup ไม่สำเร็จหรือเกิดปัญหากลางทาง จะไม่มีอะไรถูกลบเลย บรรทัดท้ายบอกเสมอว่าลบแล้วหรือไม่
- ถ้าบอกว่า `another backup is running` ให้รอ backup นั้นจบแล้วลองใหม่
- ถ้า `SITE_INDEXABLE=true` จะไม่ยอมทำงาน เพราะเว็บเปิดจริงแล้ว
- เปลี่ยนใจ: `deploy/backup/restore.sh <snapshot> --with-uploads` ด้วยรหัส snapshot ที่สคริปต์บอก แล้วทุกอย่างจะกลับมา
- backup ชุดนี้เก็บไว้ **30 วัน** แม้จะมี backup ใหม่ทุกวัน แล้ว backup คืนถัดจากนั้นลบให้เอง เพราะในนั้นอาจมีข้อมูลส่วนตัว ถ้าแน่ใจแล้วและอยากลบก่อน: `dorm run --rm -e TMPDIR=/tmp restore restic forget --prune <snapshot>`

จากนั้น**สร้าง admin ทันที** (`dorm exec api node dist/cli.js admin-create`) แล้วใส่ชั้นและห้องจริงที่ `/admin/rooms` หรือโหลดจากไฟล์ตาม[ขั้นที่ 2–3 ข้างบน](#ติดตั้งให้หอใหม่) การโหลดจากไฟล์จะเขียนทับข้อมูลหอด้วยค่าในไฟล์

### ล้างข้อมูลแล้ว seed ใหม่

**ลบข้อมูล ค่าตั้ง และรูปทั้งหมด กู้คืนไม่ได้** ใช้เมื่อ seed ค้างกลางทางและยังไม่มี backup เท่านั้น ถ้ามี backup แล้วให้ใช้[หัวข้อข้างบน](#ล้างข้อมูลตัวอย่างก่อนเปิดจริง)แทน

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

**ตอนเปิดใช้งานจริง (go-live):** เมื่อทำ [Checklist ก่อนเปิดใช้งานจริง](go-live-checklist.md) ครบแล้ว

1. ต้องมี [backup](#ตั้งค่า-backup) และซ้อม restore แล้ว ไม่เช่นนั้นข้อถัดไปจะถูกปฏิเสธ
2. ตั้ง `SITE_INDEXABLE=true` ใน `.env` แล้ว [deploy sha เดิม](#แก้ค่าใน-env)
3. ตรวจว่า `https://dorm.example.com/robots.txt` ไม่ใช่ `Disallow: /` ทั้งเว็บแล้ว และ `/sitemap.xml` มีห้องจริงครบ
4. ใน Search Console → **Sitemaps** ส่ง `https://dorm.example.com/sitemap.xml`

Google อาจใช้เวลาหลายวันหรือนานกว่านั้นกว่าจะแสดงผล และไม่รับประกันว่าจะเก็บทุกหน้า

## Google Business Profile

ทำให้หอขึ้นใน Google Maps พร้อมลิงก์มาที่เว็บ ทำหลังเปิดใช้งานจริง

1. เปิด <https://www.google.com/business/> เพิ่มหรือขอสิทธิ์ดูแลหอ แล้วยืนยันตามวิธีที่ Google ให้
2. ใส่ **Website** เป็น `https://dorm.example.com`
3. ตรวจให้ **ชื่อ ที่อยู่ และเบอร์โทร ตรงกันทุกตัวอักษร** กับข้อมูลใน `/admin/settings` ซึ่งเว็บส่งให้ Google ในรูปแบบ JSON-LD
4. ตรวจ JSON-LD ของหน้าแรกได้ที่ <https://validator.schema.org> โดยวาง URL ของเว็บ ต้องไม่มี error

ถ้าเปลี่ยนเบอร์หรือที่อยู่ภายหลัง ให้แก้ทั้งสองที่

## Worker และงานเบื้องหลัง

`worker` ส่งอีเมลและแจ้งเตือน ปล่อยห้องที่หมดเวลาจอง และลบข้อมูลที่หมดอายุ ถ้ามันหยุด `/api/health` จะเป็น `"jobs":"stale"` และ uptime monitor จะเตือน

สั่งงานหนึ่งรอบทันทีด้วย `dorm exec worker node dist/cli.js jobs run <ชื่องาน>` ทำซ้ำได้ ไม่มีผลเสีย

| ชื่องาน                 | ทำอะไร                                              |
| -------------------- | -------------------------------------------------- |
| `dispatch`           | ส่งอีเมลและแจ้งเตือนที่ค้าง                                |
| `hold-sweep`         | ปล่อยห้องของการจองที่หมดเวลา                            |
| `verification-sweep` | ลบคำขอที่ไม่ได้ยืนยันอีเมลเกิน 24 ชั่วโมง                     |
| `invariants`         | ตรวจว่าข้อมูลไม่ขัดกันเอง                                |
| `housekeeping`       | ลบ session, ลิงก์, แจ้งเตือนเก่า และไฟล์ที่ไม่มีใครใช้           |

ต้องจบด้วย `<ชื่องาน>: ok`

## คำสั่งที่ใช้บ่อย

```sh
dorm ps                                             # อะไรรันอยู่บ้าง
dorm logs --tail 100 -f api                         # ดู log (api, worker, web, caddy, db, backup) ออกด้วย Ctrl+C
dorm restart worker                                 # restart ทีละตัว
dorm exec worker node dist/cli.js jobs run dispatch  # ส่งอีเมลที่ค้างทันที
dorm exec api node dist/cli.js admin-create         # สร้างบัญชี admin เพิ่ม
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
| `refused ... do not say which release`                | ดู [ไม่รู้ว่าเวอร์ชันไหนรันอยู่](#ไม่รู้ว่าเวอร์ชันไหนรันอยู่) |
| `refused ... MB of the disk are free`                | disk ใกล้เต็ม ดู [เฝ้าดูพื้นที่ disk](#เฝ้าดูพื้นที่-disk) |
| `FAILED (75): migrating the database`               | มีงานอื่นใช้ฐานข้อมูลนาน สคริปต์ลองซ้ำให้แล้ว 5 ครั้ง รอสักครู่แล้ว deploy ใหม่ได้ ไม่มีข้อมูลเสียหาย                                                                                                                 |
| `WARNING ... no valid certificate yet`              | ตรวจว่า DNS ชี้มาที่ server (รวม `AAAA`) และ port 80, 443 เปิด แล้วดู `dorm logs caddy` Caddy ลองใหม่เอง อย่า deploy ซ้ำหลายรอบ เพราะ Let's Encrypt จำกัดจำนวนครั้ง                                          |
| login แล้วกลับมาหน้า login เดิม                          | เปิดเว็บด้วยที่อยู่ที่ไม่ใช่ `https://<DOMAIN>` หรือมี proxy อื่นคั่นหน้า Caddy cookie ใช้ได้กับ https เท่านั้น                                                                                                      |
| ผู้ใช้หลายคนได้ "ลองใหม่ภายหลัง" พร้อมกัน                      | ระบบเห็นทุกคนเป็น IP เดียวกัน ทำ [ตรวจ IP ของผู้เข้าชม](#ตรวจ-ip-ของผู้เข้าชม)                                                                                                                              |
| `password authentication failed` หลังแก้ `.env`        | แก้ `POSTGRES_PASSWORD` อย่างเดียว ดู [เปลี่ยนรหัส](#เปลี่ยนรหัส)                                                                                                                                       |
| `WARNING: THERE IS NO BACKUP OF THIS SITE`          | ท้ายข้อความบอกสาเหตุ: ยังไม่ได้ [ตั้งค่า backup](#ตั้งค่า-backup), รหัสหรือ key ผิด, ต่อ bucket ไม่ได้ หรือเป็นเครื่องใหม่ที่ยังไม่ได้ restore เว็บรันปกติ แต่ต้องแก้                                                       |
| `the repository has backups that this server did not make` | server นี้ยังไม่เคย backup แต่ใน bucket มีของเดิม ให้ [restore](#server-เสียทั้งเครื่อง) ก่อน ถ้าแน่ใจว่าไม่ต้องการของเดิม: `dorm exec backup backup.sh --this-is-right`                                        |
| `this is not the repository of the backups before`  | `RESTIC_REPOSITORY` เปลี่ยนไปจากเดิม ถ้าพิมพ์ผิดให้แก้ ถ้าตั้งใจย้าย bucket: `dorm exec backup backup.sh --this-is-right`                                                                                       |
| `refused ... .env has changed since the last deployment` | แก้ `.env` แล้วยังไม่ได้ deploy ให้ deploy sha เดิมก่อน restore                                                                                                                                       |
| `/api/health` เป็น `"jobs":"stale"`                   | worker ไม่ทำงาน ดู `dorm logs --tail 100 worker` แล้ว `dorm restart worker`                                                                                                                       |
| อัปโหลดรูปไม่ได้ (413)                                   | ไฟล์ใหญ่เกิน 5 MB ให้ย่อรูปก่อน                                                                                                                                                                      |
| `Pool overlaps with other one on this address space` | network ของ container ชนกับของเดิม ตั้ง `STACK_NET` (และ `STACK_NET6`) ใน `.env` เป็นค่าอื่น                                                                                                               |

### ไม่รู้ว่าเวอร์ชันไหนรันอยู่

`refused ... do not say which release they are` แปลว่ามี container ของเว็บอยู่ แต่ไฟล์ `.deployed-tag` หายหรือเสีย สคริปต์จึงไม่กล้าทำอะไร เพราะถ้า deploy ไม่สำเร็จจะถอยกลับไม่ได้

1. ดู sha 40 ตัวท้ายชื่อ image ของ `api`:

   ```sh
   docker ps -a --filter label=com.docker.compose.project=tew-resident --format '{{.Names}} {{.Image}} {{.Status}}'
   ```

2. ถ้าเว็บใช้งานได้ และมี `releases/<sha>` กับ `.env.deployed` อยู่ใน `/opt/tew-resident` ให้เขียน sha นั้นกลับลงไป แล้ว deploy ใหม่ได้:

   ```sh
   echo <sha> >/opt/tew-resident/.deployed-tag
   ```

   ถ้าขาดแค่ `.env.deployed` และไม่ได้แก้ `.env` หลัง deploy ครั้งล่าสุด: `cp -p /opt/tew-resident/.env /opt/tew-resident/.env.deployed`

3. ถ้าเว็บ**ไม่เคย**ใช้งานได้เลย (deploy ครั้งแรกค้างกลางทาง) ให้ลบ container แล้ว deploy ใหม่ ฐานข้อมูลและรูปยังอยู่ **ห้ามใส่ `-v`**:

   ```sh
   docker compose -p tew-resident down
   ```
