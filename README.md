# แชทบอท LINE OA โรงพยาบาลกาฬสินธุ์ (Kalasin Hospital LINE OA Assistant)

ระบบแชทบอท LINE Official Account ความเสถียรสูงสำหรับ **โรงพยาบาลกาฬสินธุ์** จัดโครงสร้างแบบเข้าใจง่าย แยกฝั่ง **`frontend/` (หน้าเว็บผู้ดูแล)** และ **`backend/` (ระบบหลังบ้านและสมองกลบอท)** ออกจากกันอย่างชัดเจน ตั้งชื่อทุกโฟลเดอร์และไฟล์ให้สื่อความหมายตรงไปตรงมา แม้ไม่มีพื้นฐานโปรแกรมมิ่งลึกก็เปิดดูและแก้ไขต่อได้ทันที

---

## โครงสร้างโฟลเดอร์และไฟล์ทั้งหมด (อ่านชื่อแล้วรู้หน้าที่ทันที)

```text
Hospital/
├── frontend/                                     # 🖥️ ฝั่งหน้าเว็บผู้ดูแลระบบ (Next.js 15 + React 19)
│   └── src/
│       ├── app/                                  # โครงหลักของเว็บ Next.js (layout.tsx, page.tsx, globals.css)
│       ├── screens/                              # หน้าจอใช้งานทั้ง 7 หน้า
│       │   ├── LoginPage.tsx                     # หน้าเข้าสู่ระบบผู้ดูแล
│       │   ├── DashboardPage.tsx                 # หน้าภาพรวมระบบ & สถานะคลินิกสด
│       │   ├── LiveChatPage.tsx                  # หน้าศูนย์แชทสดคุยกับผู้ป่วย
│       │   ├── ClinicsAndHolidaysPage.tsx        # หน้าจัดการคลินิก ตารางเวลา วันหยุด & ประกาศ
│       │   ├── FaqKnowledgePage.tsx              # หน้าคลังคำถามพบบ่อย (FAQ) & คำถามรอนำเข้า
│       │   ├── ChatSimulatorAndSettingsPage.tsx  # หน้าจำลองแชทมือถือ LINE & ตั้งค่าระบบ/ฐานข้อมูล
│       │   └── QuickSearchPopup.tsx              # หน้าต่างค้นหาด่วน (กด Ctrl + K)
│       └── helpers/                              # ตัวช่วยเชื่อมต่อหลังบ้าน
│           ├── backend-api.ts                    # ฟังก์ชันรับ-ส่งข้อมูล API และเสียงแจ้งเตือน
│           └── data-types.ts                     # รูปแบบชนิดข้อมูลทั้งหมดของหน้าเว็บ
│
├── backend/                                      # ⚙️ ฝั่งระบบหลังบ้านและแชทบอท (Fastify 5 + SQLite WAL)
│   ├── src/
│   │   ├── start-server.ts                       # ไฟล์เริ่มต้นเปิดเซิร์ฟเวอร์พอร์ต 3000
│   │   ├── create-server-app.ts                  # ไฟล์ประกอบระบบทั้งหมดเข้าด้วยกัน
│   │   ├── api/                                  # 🌐 ชั้นรับ-ส่งข้อมูล API (แยก Routes & Controllers)
│   │   │   ├── routes/                           # สารบัญเส้นทาง URL ทั้งหมด
│   │   │   │   ├── index.ts                      # จุดรวมเส้นทางทั้งหมด
│   │   │   │   ├── admin-web.routes.ts           # เส้นทางสำหรับหน้าเว็บผู้ดูแล (/admin/api/*)
│   │   │   │   ├── line-webhook.routes.ts        # เส้นทางรับข้อความจากแอป LINE (/webhook/line)
│   │   │   │   └── server-health.routes.ts       # เส้นทางเช็คความพร้อมเซิร์ฟเวอร์ (/health, /ready)
│   │   │   ├── controllers/                      # ตัวควบคุมการทำงานแยกตามหมวดหมู่ (8 ไฟล์)
│   │   │   │   ├── login.controller.ts           # จัดการล็อกอิน / ออกจากระบบ
│   │   │   │   ├── dashboard-and-simulator.controller.ts
│   │   │   │   ├── clinics-and-holidays.controller.ts
│   │   │   │   ├── faqs-and-announcements.controller.ts
│   │   │   │   ├── live-chat.controller.ts
│   │   │   │   ├── database-and-backup.controller.ts
│   │   │   │   ├── line-webhook.controller.ts
│   │   │   │   └── server-health.controller.ts
│   │   │   ├── security/
│   │   │   │   └── admin-login-guard.ts          # ตรวจคุกกี้ล็อกอิน & กันเดารหัส
│   │   │   └── validation/
│   │   │       └── input-data-rules.ts           # กฎตรวจสอบความถูกต้องของข้อมูลที่กรอกเข้ามา
│   │   │
│   │   ├── chatbot/                              # 🧠 สมองกลแชทบอทตอบคำถามอัตโนมัติ
│   │   │   ├── chatbot-main-brain.ts             # สมองหลักตัดสินใจเลือกคำตอบ 4 ขั้นตอน
│   │   │   ├── question-classifier.ts            # ตัวแยกแยะว่าผู้ป่วยกำลังถามเรื่องอะไร
│   │   │   ├── reply-plan-types.ts               # รูปแบบโครงสร้างแผนคำตอบ
│   │   │   ├── safety/
│   │   │   │   ├── emergency-1669-detector.ts    # ตัวตรวจจับอาการฉุกเฉินแจ้งโทร 1669 ทันที
│   │   │   │   └── spam-protection.ts            # ตัวกันคนส่งข้อความรัวเกินกำหนด
│   │   │   ├── opening-hours/
│   │   │   │   ├── opening-hours-calculator.ts   # ตัวคำนวณว่าตอนนี้คลินิกเปิด/ตัดคิว/ปิด และเปิดอีกทีเมื่อไหร่
│   │   │   │   └── opening-hours-types.ts
│   │   │   ├── faq-search/
│   │   │   │   ├── faq-search-engine.ts          # ตัวค้นหาคำตอบจากคลังความรู้ FAQ
│   │   │   │   └── thai-word-splitter.ts         # ตัวตัดคำภาษาไทยและจับคำพ้องความหมาย
│   │   │   ├── thai-time/
│   │   │   │   ├── thai-clock.ts                 # นาฬิกาเวลาประเทศไทย (พ.ศ.)
│   │   │   │   └── thai-date-understanding.ts    # ตัวแปลคำพูดเวลา เช่น "พรุ่งนี้", "วันเสาร์", "สงกรานต์"
│   │   │   └── ai-assistant/
│   │   │       ├── gemini-ai-helper.ts           # ตัวช่วยตอบด้วย Gemini AI (อ้างอิงข้อมูล รพ. เท่านั้น)
│   │   │       └── ai-error-shield.ts            # ตัวตัดสลับอัตโนมัติหากระบบ AI ขัดข้อง
│   │   │
│   │   ├── database/                             # 🗄️ ชั้นจัดการฐานข้อมูล
│   │   │   ├── index.ts                          # จุดเชื่อมฐานข้อมูลและระบบสำรอง/กู้คืนไฟล์ JSON
│   │   │   ├── sqlite-connection.ts              # ตัวเชื่อมต่อไฟล์ฐานข้อมูล SQLite
│   │   │   ├── tables-structure.ts               # โครงสร้างตารางทั้ง 11 ตาราง
│   │   │   ├── initial-hospital-data.ts          # ข้อมูลตั้งต้น 14 คลินิก วันหยุด และ FAQ
│   │   │   ├── daily-auto-backup.ts              # ระบบสำรองข้อมูลรายวันอัตโนมัติ
│   │   │   ├── database-types.ts
│   │   │   └── queries/                          # คำสั่งดึง/บันทึกข้อมูลแยกตามเรื่อง
│   │   │       ├── clinic-queries.ts             # ข้อมูลคลินิกและเวลาทำการ
│   │   │       ├── holiday-queries.ts            # ข้อมูลวันหยุดราชการ
│   │   │       ├── faq-and-notice-queries.ts     # ข้อมูล FAQ และประกาศแจ้งเตือน
│   │   │       ├── live-chat-queries.ts          # ข้อมูลห้องแชทสดและโหมดพนักงาน
│   │   │       ├── usage-stats-queries.ts        # ข้อมูลสถิติการใช้งาน
│   │   │       └── hospital-info-queries.ts      # ข้อมูลเบอร์โทรและที่อยู่โรงพยาบาล
│   │   │
│   │   ├── line-messaging/                       # 💬 ชั้นสร้างข้อความส่งเข้าแอป LINE
│   │   │   ├── line-api-sender.ts                # ตัวส่งข้อความเข้า LINE API
│   │   │   ├── line-card-templates.ts            # แม่แบบการ์ดสวยงาม (Flex Message)
│   │   │   ├── quick-reply-buttons.ts            # ปุ่มตัวเลือกด่วนด้านล่างจอแชท
│   │   │   └── rich-menu-6-buttons.ts            # ตั้งค่าเมนูใหญ่ 6 ปุ่มหน้าแชท LINE
│   │   │
│   │   └── settings/                             # 🔧 อ่านค่าตั้งต้นระบบ
│   │       ├── env-config.ts                     # อ่านค่าจากไฟล์ .env
│   │       └── bot-24x7-status.ts                # อ่านสถานะการทำงาน 24 ชม.
│   │
│   └── tests/                                    # ✅ ชุดทดสอบความถูกต้องอัตโนมัติ 42 ข้อ
│
├── database/                                     # 📘 พจนานุกรมข้อมูล (DATA_DICTIONARY.md) & ซิงค์ PostgreSQL
├── scripts/                                      # 🛠️ เครื่องมือสั่งงานอัตโนมัติ
│   ├── database/                                 # สำรอง, จัดระเบียบ, เชื่อม PostgreSQL 17
│   ├── line-oa/                                  # เช็คการเชื่อมต่อ LINE, อัปเดต Webhook, อัปโหลด Rich Menu
│   └── run-24x7/                                 # ระบบเฝ้าบอทออนไลน์ 24 ชม. ฟรี (keep-bot-alive-24x7.ts)
└── assets/                                       # รูปภาพเมนู Rich Menu (richmenu-kalasin.jpg)
```

---

## คำสั่งใช้งานหลัก

- **เปิดบอทออนไลน์ 24 ชม. (ฟรี 100%):** `npm run start:24x7` *(หรือดับเบิลคลิก `Start-Bot-24x7.bat`)*
- **รันโหมดพัฒนาหลังบ้าน:** `npm run dev`
- **รันโหมดพัฒนาหน้าเว็บ:** `npm run dev:frontend`
- **Build ระบบทั้งหมด:** `npm run build`
- **ทดสอบความถูกต้องทั้งหมด (42 ข้อ):** `npm test`
- **จัดระเบียบฐานข้อมูล:** `npm run db:optimize`
