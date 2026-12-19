# แชทบอท LINE OA โรงพยาบาลกาฬสินธุ์ (Kalasin Hospital LINE OA Assistant)

ระบบแชทบอท LINE Official Account ความเสถียรสูงสำหรับ **โรงพยาบาลกาฬสินธุ์** ออกแบบด้วยสถาปัตยกรรม **4-Stage Hybrid (Deterministic-First + Grounded Gemini AI Fallback)** เพื่อให้ตอบคำถามได้เร็ว ตรงประเด็น ไม่แต่งข้อมูลเอง และมีหน้า **Admin Web UI + LINE Simulator (Time-Travel)** ให้เจ้าหน้าที่โรงพยาบาลดูแลเวลาทำการ วันหยุด ประกาศ และ FAQ ได้เองโดยไม่ต้องแก้โค้ด

## จุดเด่นของระบบ
- **Real-Time Schedule Engine (`Asia/Bangkok`):** คำนวณสถานะเปิด-ปิดสดตามเวลาประเทศไทย แยกสถานะ `เปิดอยู่` / `ปิดรับบัตรคิวแล้ว` / `ปิดทำการ` พร้อมคำนวณ **รอบเปิดถัดไป** ข้ามวันเสาร์-อาทิตย์ วันหยุดราชการไทย และประกาศปิดพิเศษเฉพาะวัน
- **4-Stage Hybrid Pipeline:**
  1. **Stage 0 (Emergency Guard, <5ms):** ดักจับภาวะฉุกเฉินวิกฤตทันที ส่งการ์ดโทร `1669` + ห้องฉุกเฉิน ER 24 ชม.
  2. **Stage 1 (Postback & Real-Time Schedule Engine, <20ms):** ตอบคำถามวัน-เวลาเปิดปิด คลินิกในเวลา/นอกเวลา (SMC) วันหยุดราชการ และเบอร์ติดต่อได้แม่นยำ 100%
  3. **Stage 2 (Thai BM25 + Synonym FAQ Search, <30ms):** ตัดคำภาษาไทยด้วย `Intl.Segmenter('th')` ค้นหาคำตอบที่ผ่านการรับรองจากฐานข้อมูลโดยไม่ต้องเรียก AI
  4. **Stage 3 (Grounded Gemini AI + Circuit Breaker):** ตอบคำถามภาษาธรรมชาติโดยอ้างอิงเฉพาะฐานข้อมูลของโรงพยาบาล หาก API ล่มหรือช้าเกินกำหนดจะสลับไป Safe Fallback อัตโนมัติทันที
- **Built-in Thai Admin Web UI (`/admin`):** จัดการคลินิก เวลาทำการ วันหยุด ข้อยกเว้นเฉพาะวัน ประกาศ FAQ, แปลงคำถามที่ตอบไม่ได้เป็น FAQ ใน 1 คลิก, สำรอง/กู้คืน JSON และทดสอบแชทพร้อมจำลองวันเวลา (Time-Travel)

## การติดตั้งและเริ่มต้นใช้งาน (Local)

> ต้องใช้ **Node.js v22.12+** (ใช้ `node:sqlite` และ `Intl.Segmenter('th')` ในตัว ไม่ต้องติดตั้ง Build Tools เพิ่ม)

1. คัดลอกไฟล์ตั้งค่า:
   ```powershell
   Copy-Item .env.example .env
   ```
   *(แก้ไข `ADMIN_PASSWORD` และ `SESSION_SECRET` ใน `.env` ก่อนใช้งานจริง)*

2. ติดตั้งแพ็กเกจ (หากยังไม่ได้ติดตั้ง):
   ```powershell
   npm install
   ```

3. รันเซิร์ฟเวอร์ทดสอบ:
   ```powershell
   npm run dev
   ```
   เปิดหน้าจัดการหลังบ้านและ LINE Simulator ได้ทันทีที่: `http://localhost:3000/admin/`

## การเชื่อมกับ LINE Official Account จริง
1. เปิด [LINE Developers Console](https://developers.line.biz/) → สร้าง Messaging API Channel
2. นำ **Channel Secret** และ **Channel Access Token (long-lived)** มาใส่ใน `.env`:
   ```env
   LINE_CHANNEL_SECRET=your_channel_secret
   LINE_CHANNEL_ACCESS_TOKEN=your_channel_access_token
   ```
3. *(ไม่บังคับ)* หากต้องการเปิดใช้ AI ชั้น Stage 3 สำหรับคำถามภาษาพูดที่ซับซ้อน ให้ใส่ `GEMINI_API_KEY=...` ใน `.env` (หากเว้นว่าง ระบบจะทำงานแบบ Deterministic + Smart Search ภาษาไทย 100%)
4. ตั้งค่า **Webhook URL** บน LINE Developers Console เป็น:
   ```text
   https://<your-https-domain>/webhook/line
   ```
   แล้วกด **Verify** และเปิด **Use webhook** (และปิด Auto-reply messages ใน LINE Official Account Manager เพื่อไม่ให้ชนกับบอท)
5. ติดตั้ง Rich Menu 6 ช่อง (เตรียมภาพขนาด `2500x1686` PNG/JPEG):
   ```powershell
   npm run line:richmenu -- --image ./richmenu.png
   ```

## คำสั่งที่มีประโยชน์
- `npm run dev` — รันโหมดพัฒนาพร้อม auto-reload
- `npm run typecheck` — ตรวจสอบ TypeScript ทั้งโปรเจกต์
- `npm test` — รันชุดทดสอบ Unit + Integration (Vitest)
- `npm run build` — คอมไพล์สำหรับ Production ไปยัง `dist/`
- `npm start` — รันเวอร์ชัน Production จาก `dist/`
- `npm run db:seed` — ตรวจสอบและสร้างฐานข้อมูลตั้งต้น
- `npm run db:backup` — สำรองฐานข้อมูลเป็นไฟล์ JSON ไปที่ `backups/` (และระบบสำรองอัตโนมัติวันละ 1 ครั้งพร้อมเก็บย้อนหลัง 14 วัน)
- `npm run line:check` — ตรวจสอบสถานะการเชื่อมต่อ LINE OA, Webhook และ Rich Menu
- `npm run line:richmenu` — อัปโหลดและตั้ง Rich Menu 6 ช่อง (`assets/richmenu-kalasin.jpg`)
- `npm run line:webhook -- https://<domain>/webhook/line` — ตั้งค่าและทดสอบ Verify Webhook อัตโนมัติ

---

## คู่มือเปิดใช้งานจริง 24 ชม. แบบฟรี 100% (ไม่มีค่าใช้จ่ายรายเดือน)

ระบบนี้ออกแบบให้ใช้งานได้ **ฟรีทุกส่วนประกอบ**:
- **LINE OA แพ็กเกจฟรี:** Reply API (บอทตอบกลับข้อความ/Flex Message) **ฟรีไม่จำกัดจำนวนข้อความ** + พนักงานตอบสดผ่าน `chat.line.biz` **ฟรีไม่จำกัด**
- **ฐานข้อมูล & Auto-Backup:** SQLite WAL + สำรองรายวันอัตโนมัติในเครื่อง (`backups/`) **ฟรี 0 บาท**
- **ความปลอดภัย & PDPA:** Login Brute-Force Lockout, Security Headers, CSRF Guard, ลบประวัติแชทเก่าอัตโนมัติตาม `CHAT_RETENTION_DAYS` (ค่าเริ่มต้น 30 วัน) **ฟรีในตัว**
- **AI (ไม่บังคับ):** ทำงานแบบ Deterministic + Thai Smart Search ฟรี 100% โดยไม่ต้องใส่ API Key (หรือใส่ `GEMINI_API_KEY` ฟรีจาก Google AI Studio ได้หากต้องการเพิ่มความเข้าใจภาษาพูด)

### แนวทางโฮสต์ฟรี 24 ชม. ที่แนะนำที่สุดสำหรับโรงพยาบาล
1. **รันฟรี 24 ชม. อัตโนมัติบนเครื่องคอมพิวเตอร์/เซิร์ฟเวอร์โรงพยาบาล (ไม่ต้องเสียเงิน ไม่ต้องซื้อโดเมน):**
   - ดับเบิลคลิกไฟล์ **`Start-Bot-24x7.bat`** (หรือรัน `npm run service:install` และ `npm run start:24x7`)
   - ระบบ **Self-Healing Supervisor (`scripts/supervisor-24x7.ts`)** จะ:
     - เปิดบอทและ Cloudflare HTTPS Tunnel ให้อัตโนมัติในเบื้องหลัง (ไม่มีหน้าต่างดำเกะกะ)
     - **อัปเดตและ Verify Webhook URL ใหม่เข้า LINE OA ให้อัตโนมัติ** ทุกครั้งที่เปิดเครื่องใหม่หรืออินเทอร์เน็ตตัดต่อใหม่
     - ตรวจสอบสุขภาพระบบ (`/health`) ทุก 45 วินาที หากโปรเซสค้างหรือหลุดจะซ่อมตัวเองทันที
     - ตั้งค่าไม่ให้ Windows หลับเมื่อเสียบสายชาร์จ และเริ่มทำงานเองอัตโนมัติทุกครั้งที่เปิดเครื่อง (หากต้องการหยุดชั่วคราว ดับเบิลคลิก `Stop-Bot-24x7.bat`)
2. **รันฟรี 24 ชม. บน Cloud (กรณีต้องการปิดเครื่องคอมพิวเตอร์):**
   - Deploy ขึ้น **Render.com (Free Plan)** ด้วยไฟล์ `render.yaml` / `Dockerfile`
   - ใช้ **UptimeRobot.com (ฟรี)** ตั้ง Ping ไปที่ `https://<ชื่อเว็บ>/health` ทุก 5 นาที เพื่อให้บอทตื่นตัวตลอด 24 ชม. ฟรี 0 บาท


