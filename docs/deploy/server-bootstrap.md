# เตรียม server ครั้งแรก

ทำครั้งเดียวต่อ server 1 เครื่อง ใช้เวลาประมาณครึ่งชั่วโมง เมื่อเสร็จแล้วไปต่อที่ [Deploy ครั้งแรก](README.md#deploy-ครั้งแรก)

ตัวอย่างทั้งหมดใช้ชื่อสมมติ `dorm.example.com` ให้เปลี่ยนเป็นโดเมนจริงของหอ คำสั่งเขียนสำหรับ **Ubuntu 24.04 LTS**

สัญลักษณ์ที่ใช้:

- **[เครื่องเรา]** พิมพ์ใน terminal ของคอมพิวเตอร์ตัวเอง
- **[root]** พิมพ์บน server หลัง `ssh root@<IP ของ server>`
- **[deploy]** พิมพ์บน server หลัง `ssh deploy@<IP ของ server>`

## 1. เช่า server

เลือกตามนี้:

- 2 vCPU, RAM 2 GB ขึ้นไป, disk 40 GB ขึ้นไป
- CPU แบบ **x86-64 (amd64)** เท่านั้น image ของระบบนี้รันบนเครื่อง ARM ไม่ได้
- Ubuntu 24.04 LTS, มี IPv4 และถ้าเลือกได้ให้เปิด IPv6 ด้วย
- region ใกล้ไทย เช่น สิงคโปร์
- ตอนสร้าง ให้เลือก login ด้วย **SSH key** ไม่ใช่ password

ถ้ายังไม่มี SSH key **[เครื่องเรา]**:

```sh
ssh-keygen -t ed25519
cat ~/.ssh/id_ed25519.pub   # บรรทัดนี้คือส่วนที่เปิดเผยได้ ใส่ในหน้าเว็บของผู้ให้บริการ
```

ไฟล์ `~/.ssh/id_ed25519` (ไม่มี `.pub`) เป็นความลับ ห้ามส่งให้ใคร

## 2. ชี้โดเมนมาที่ server

ในหน้า DNS ของผู้ขายโดเมน เพิ่ม record:

| Type   | Name                     | Value                                       |
| ------ | ------------------------ | ------------------------------------------- |
| `A`    | `dorm.example.com`       | IPv4 ของ server                             |
| `AAAA` | `dorm.example.com`       | IPv6 ของ server (ไม่มี IPv6 ก็ไม่ต้องใส่)        |
| `A`    | `www.dorm.example.com`   | IPv4 ของ server (ไม่ใช้ `www` ก็ไม่ต้องใส่)      |

- ถ้าใส่ `AAAA` ค่าต้องถูก ถ้าผิดจะขอ certificate ไม่ได้
- ถ้าใช้ DNS ของ Cloudflare ให้ตั้งเป็น **DNS only** (เมฆสีเทา) ถ้าเปิด proxy (เมฆสีส้ม) ระบบจะเห็นผู้เข้าชมทุกคนเป็น IP ของ Cloudflare และระบบจำกัดจำนวนครั้งจะทำงานผิด

ตรวจ **[เครื่องเรา]** ต้องได้ IP ของ server (อาจต้องรอหลัง DNS เปลี่ยน):

```sh
dig +short dorm.example.com
```

## 3. อัปเดตระบบและติดตั้งเครื่องมือ

**[root]**

```sh
apt-get update && apt-get -y upgrade
apt-get -y install ca-certificates curl git ufw unattended-upgrades
```

## 4. สร้าง deploy user

ทุกอย่างของเว็บทำด้วย user ชื่อ `deploy` ส่วน `root` ใช้เฉพาะดูแลเครื่อง **[root]**

```sh
adduser --disabled-password --gecos '' deploy
install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
install -m 600 -o deploy -g deploy /root/.ssh/authorized_keys /home/deploy/.ssh/authorized_keys
install -d -m 755 -o deploy -g deploy /opt/tew-resident
```

เปิด terminal **อีกหน้าต่าง** แล้วตรวจว่า `ssh deploy@<IP ของ server>` เข้าได้ ก่อนทำขั้นต่อไป

## 5. SSH key เท่านั้น

ปิดการ login ด้วย password **[root]**

```sh
cat >/etc/ssh/sshd_config.d/00-keys-only.conf <<'CONF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
CONF
sshd -t && systemctl restart ssh
```

**อย่าปิดหน้าต่างเดิม** จนกว่าจะเปิดหน้าต่างใหม่แล้ว `ssh` เข้าได้ทั้ง `root` และ `deploy` ถ้าเข้าไม่ได้ ให้ลบไฟล์นี้ในหน้าต่างเดิมแล้ว `systemctl restart ssh`

## 6. Firewall (ufw)

เปิดแค่ SSH, HTTP และ HTTPS **[root]**

```sh
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable
ufw status
```

- ต้องมี `OpenSSH` ในรายการก่อน `enable` ไม่เช่นนั้นจะ `ssh` เข้าไม่ได้อีก
- ถ้าผู้ให้บริการมี firewall ของตัวเองในหน้าเว็บ ให้เปิด port ชุดเดียวกัน
- **Docker เปิด port ข้าม ufw ได้** ถ้าไฟล์ compose มี `ports:` port นั้นจะเปิดสู่อินเทอร์เน็ตแม้ ufw ไม่อนุญาต ในระบบนี้มีแค่ Caddy ที่มี `ports:` ห้ามเพิ่มให้ `db`

## 7. อัปเดตความปลอดภัยอัตโนมัติ (unattended-upgrades)

**[root]**

```sh
cat >/etc/apt/apt.conf.d/20auto-upgrades <<'CONF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
CONF
systemctl enable --now unattended-upgrades
```

บางการอัปเดตมีผลหลัง restart เครื่อง ถ้ามีไฟล์ `/var/run/reboot-required` ให้เลือกช่วงที่คนน้อยแล้วสั่ง `reboot` เว็บจะกลับมาเอง

## 8. Swap 2 GB

กันหน่วยความจำเต็มบนเครื่อง 2 GB **[root]**

```sh
fallocate -l 2G /swapfile
chmod 600 /swapfile
mkswap /swapfile
swapon /swapfile
echo '/swapfile none swap sw 0 0' >>/etc/fstab
free -h   # แถว Swap ต้องเป็น 2.0Gi
```

ถ้า `free -h` มี Swap อยู่ก่อนแล้ว ข้ามขั้นนี้ได้

## 9. Docker

ติดตั้งจาก repository ของ Docker เอง (ไม่ใช่ `docker.io` ของ Ubuntu) ถ้าคำสั่งด้านล่างใช้ไม่ได้ ให้ดูฉบับล่าสุดที่ <https://docs.docker.com/engine/install/ubuntu/> **[root]**

```sh
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
. /etc/os-release
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $VERSION_CODENAME stable" \
  >/etc/apt/sources.list.d/docker.list
apt-get update
apt-get -y install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
usermod -aG docker deploy
```

ใครอยู่ในกลุ่ม `docker` มีสิทธิ์เท่ากับ `root` จึงให้เฉพาะ `deploy`

ออกจาก `ssh` แล้วเข้าใหม่เป็น `deploy` เพื่อให้กลุ่มใหม่มีผล แล้วตรวจ **[deploy]**

```sh
docker version          # ช่อง Server ต้องเป็นเวอร์ชัน 27 ขึ้นไป (จำเป็นสำหรับ IPv6)
docker compose version
```

## 10. ให้ server อ่าน repo และ image ได้

### Repo: deploy key

สร้าง key ของ server ที่อ่าน repo นี้ได้อย่างเดียว **[deploy]**

```sh
ssh-keygen -t ed25519 -f ~/.ssh/id_ed25519 -N ''
cat ~/.ssh/id_ed25519.pub
```

ที่ GitHub เปิด repo → **Settings → Deploy keys → Add deploy key** วางบรรทัดนั้น และ **ไม่** ติ๊ก "Allow write access" แล้ว clone (แทน `<owner>` ด้วยเจ้าของ repo) **[deploy]**

```sh
git clone git@github.com:<owner>/tew-resident.git /opt/tew-resident/repo
```

### Image: token ของ GHCR

Image อยู่ที่ `ghcr.io` แบบ private จึงต้อง login หนึ่งครั้ง

1. ที่ GitHub → **Settings (ของบัญชี) → Developer settings → Personal access tokens → Tokens (classic)** สร้าง token ที่มีสิทธิ์ `read:packages` **อย่างเดียว** และตั้งวันหมดอายุ
2. **[deploy]** แล้ววาง token เมื่อถาม password (หน้าจอจะไม่แสดงอะไร)

```sh
docker login ghcr.io -u <ชื่อบัญชี GitHub>
```

Docker เก็บ token ไว้ใน `~/.docker/config.json` โดยไม่เข้ารหัส จึงต้องให้สิทธิ์น้อยที่สุด จดวันหมดอายุไว้ เมื่อหมดแล้วต้องสร้างใหม่และ login อีกครั้ง ไม่เช่นนั้น deploy จะหยุดที่ `the images could not be downloaded` (เว็บที่รันอยู่ไม่กระทบ)

## 11. คำสั่งย่อ `dorm`

คำสั่งในคู่มือใช้ `dorm` แทน `docker compose` แบบเต็ม **[deploy]**

```sh
cat >>~/.bashrc <<'CONF'
dorm() {
  docker compose -p tew-resident -f /opt/tew-resident/current/compose.prod.yaml \
    --env-file /opt/tew-resident/.env "$@"
}
CONF
. ~/.bashrc
```

`dorm` ใช้ได้หลัง deploy ครั้งแรกสำเร็จ

## ตรวจก่อนไปต่อ

- [ ] `dig +short` ของโดเมนได้ IP ของ server
- [ ] `ssh` เข้าด้วย key ได้ และเข้าด้วย password ไม่ได้
- [ ] `ufw status` มีแค่ OpenSSH, 80 และ 443
- [ ] `docker version` ใช้ได้ด้วย user `deploy` โดยไม่ใช้ `sudo`
- [ ] มี `/opt/tew-resident/repo/scripts/deploy.sh`

ต่อไป: [Deploy ครั้งแรก](README.md#deploy-ครั้งแรก)
