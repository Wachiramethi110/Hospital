# แชทบอท LINE OA โรงพยาบาลกาฬสินธุ์ (Kalasin Hospital LINE OA Assistant)

ระบบแชทบอท LINE Official Account ความเสถียรสูงสำหรับ **โรงพยาบาลกาฬสินธุ์** ออกแบบด้วยสถาปัตยกรรม **4-Stage Hybrid Engine + Next.js 15 Admin Control Center** ตอบคำถามได้รวดเร็ว ตรงประเด็น ไม่แต่งข้อมูลเอง รองรับสลับโหมด **บอท ↔ เจ้าหน้าที่แชทสด (Live Handover)** และรันออนไลน์ได้ **24 ชั่วโมง ฟรี 100%**

---

## โครงสร้างโปรเจกต์ (Clean Enterprise Architecture)

```text
Hospital/
├── assets/                     # ภาพ Rich Menu 6 ช่องสำหรับ LINE OA (richmenu-kalasin.jpg)
├── backups/                    # ไฟล์สำรองฐานข้อมูล JSON อัตโนมัติรายวัน
├── data/                       # ฐานข้อมูลหลัก SQLite WAL (hospital.sqlite) & Runtime Status
├── database/                   # เอกสาร ER Diagram & สคริปต์ซิงค์ PostgreSQL 17 / DBeaver
│   ├── README.md
│   └── postgresql/schema-and-seed.sql
├── scripts/
│   ├── db/                     # backup-db.ts, optimize-db.ts, export-postgres.ts, setup-postgres-17.ps1
│   ├── line/                   # check-line-setup.ts, set-webhook.ts, setup-richmenu.ts
│   └── ops/                    # supervisor-24x7.ts, install-autostart.ps1, uninstall-autostart.ps1
├── src/                        # Backend API & 4-Stage Hybrid Bot Engine (Fastify 5 + TypeScript)
│   ├── config/                 # Environment validation (Zod) & 24/7 runtime status
│   ├── db/                     # SQLite WAL client, schema (11 tables + B-Tree indexes), 6 repositories
│   ├── domain/                 # Emergency guard, Schedule engine, Thai BM25 search, Gemini AI fallback
│   ├── line/                   # LINE SDK client, Flex Message builders, Quick Replies, Rich Menu spec
│   └── routes/                 # /webhook/line, /admin/api/*, /health, /ready
├── tests/                      # ชุดทดสอบอัตโนมัติ Vitest (Unit + Integration 42 ข้อ)
└── web/                        # Next.js 15 (App Router) + React 19 + Tailwind CSS v4 Admin UI
    └── src/
        ├── app/                # Layout, Obsidian Dark / Daylight theme, Code-split workspace shell
        ├── components/         # Overview, LiveChat, ClinicsHours, Knowledge, SystemSim, CommandPalette
        └── lib/                # API client, Web Audio notification chime, TypeScript interfaces
```

---

## คำสั่งใช้งานหลัก

| หมวดหมู่ | คำสั่ง | รายละเอียด |
|---|---|---|
| **รันจริง 24 ชม.** | `npm run start:24x7` | เปิดบอท + Cloudflare Tunnel + ซิงค์ LINE Webhook อัตโนมัติ (หรือดับเบิลคลิก `Start-Bot-24x7.bat`) |
| **พัฒนา (Dev)** | `npm run dev` | รัน Fastify Server โหมดพัฒนา (พอร์ต `3000`) |
| **พัฒนา UI** | `npm run dev:web` | รัน Next.js 15 Dev Server แบบ Live Reload (พอร์ต `3001` พร้อม Proxy ไปพอร์ต `3000`) |
| **Build & Start** | `npm run build` / `npm start` | คอมไพล์ Next.js Static Export + Backend TypeScript และรัน Production |
| **คุณภาพโค้ด** | `npm run typecheck` / `npm test` | ตรวจสอบ TypeScript ทั้งระบบ (Backend + Next.js) และรันชุดทดสอบ Vitest |
| **ฐานข้อมูล** | `npm run db:optimize` | ตรวจ Integrity, Foreign Keys, WAL Checkpoint และอัปเดตสถิติ Indexes |
| **สำรอง/ซิงค์ DB** | `npm run db:backup` / `npm run db:export:pg` | สำรองไฟล์ JSON หรือซิงค์ข้อมูลสดออกเป็นไฟล์ SQL สำหรับ PostgreSQL 17 (DBeaver) |
| **ตั้งค่า LINE** | `npm run line:check` / `npm run line:richmenu` | ตรวจสอบสถานะการเชื่อมต่อ LINE OA และอัปโหลด Rich Menu 6 ช่อง |

---

## หน้าจัดการระบบ Next.js 15 Control Center
เปิดใช้งานได้ที่ `http://localhost:3000/admin/`
- **5 Workspaces ไม่รกตา:** ภาพรวมระบบ (`Alt+1`), ศูนย์แชทสด (`Alt+2`), คลินิก & วันหยุด (`Alt+3`), คลังความรู้ FAQ (`Alt+4`), ทดสอบ & ตั้งค่า (`Alt+5`)
- **Command Palette (`Ctrl + K` / `⌘K`):** ค้นหาด่วนและสั่งการจากคีย์บอร์ดได้ทันที
- **Obsidian Dark & Crisp Daylight:** รองรับทั้งโหมดมืดถนอมสายตาและโหมดสว่างคมชัด
