# พจนานุกรมข้อมูล (Data Dictionary) และสถาปัตยกรรมโมดูลระบบ
**ระบบแชทบอท LINE OA และศูนย์ควบคุมโรงพยาบาลกาฬสินธุ์ (Kalasin Hospital LINE OA Assistant)**

> เอกสารฉบับนี้อธิบายโครงสร้างฐานข้อมูลครบทั้ง **11 ตารางหลัก + 2 SQL Views + ดัชนี (Indexes)** พร้อมรายละเอียดหน้าที่ของ **ทุกโมดูลในระบบ (Backend, Hybrid Engine, LINE Interface, Next.js 15 Admin UI, Ops 24/7 และชุดทดสอบ 42 ข้อ)** ตรงตามซอร์สโค้ดจริง 100%

---

## ส่วนที่ 1: ภาพรวมสถาปัตยกรรมฐานข้อมูล & ER Diagram

ระบบออกแบบฐานข้อมูลแบบ **Dual-Ready Architecture**:
- **ฐานข้อมูลหลักขณะรันจริง (Primary Runtime):** `SQLite 3 (WAL Mode)` ที่ `data/hospital.sqlite` ปรับจูนด้วย `PRAGMA mmap_size = 64MB`, `cache_size = 16MB`, `temp_store = MEMORY`, `foreign_keys = ON` ความเร็วระดับ `< 0.05 ms`
- **ฐานข้อมูลสำเนาสำหรับวิเคราะห์/DBeaver/pgAdmin 4:** `PostgreSQL 17` ฐานข้อมูล `kalasin_hospital` (`localhost:5432`) ซิงค์ผ่าน `database/postgresql/schema-and-seed.sql`

```mermaid
erDiagram
  clinics ||--o{ clinic_schedules : "has weekly slots (CASCADE)"
  clinics ||--o{ schedule_overrides : "has special date rules (CASCADE)"
  clinics ||--o{ announcements : "has targeted notices (SET NULL)"
  clinics ||--o{ faqs : "linked to clinic (SET NULL)"
  chat_sessions ||--o{ chat_messages : "contains messages (CASCADE)"

  hospital_settings {
    TEXT key PK
    TEXT value
    TEXT updated_at
  }
  clinics {
    TEXT id PK
    TEXT code UK
    TEXT name_th
    TEXT short_name_th
    TEXT category
    TEXT aliases_json
    TEXT building
    TEXT phone_ext
    TEXT direct_phone
    INTEGER is_24h
    TEXT holiday_policy
    TEXT notes_th
    INTEGER verified
    INTEGER is_active
    INTEGER sort_order
    TEXT updated_at
  }
  clinic_schedules {
    INTEGER id PK
    TEXT clinic_id FK
    INTEGER day_of_week
    TEXT session_label
    TEXT open_time
    TEXT close_time
    TEXT last_reg_time
    INTEGER is_closed
  }
  holidays {
    TEXT date PK
    TEXT name_th
    INTEGER is_official_holiday
    TEXT notes_th
    TEXT updated_at
  }
  schedule_overrides {
    INTEGER id PK
    TEXT clinic_id FK
    TEXT date
    INTEGER is_closed
    TEXT open_time
    TEXT close_time
    TEXT last_reg_time
    TEXT reason_th
    TEXT created_at
  }
  announcements {
    INTEGER id PK
    TEXT title_th
    TEXT body_th
    TEXT severity
    TEXT clinic_id FK
    TEXT start_date
    TEXT end_date
    INTEGER is_active
    TEXT updated_at
  }
  faqs {
    INTEGER id PK
    TEXT category
    TEXT question_th
    TEXT keywords_json
    TEXT answer_th
    TEXT related_clinic_id FK
    INTEGER verified
    INTEGER is_active
    TEXT updated_at
  }
  processed_events {
    TEXT event_id PK
    TEXT received_at
  }
  interaction_logs {
    INTEGER id PK
    TEXT channel
    TEXT user_hash
    TEXT query_text
    TEXT stage_used
    TEXT intent
    REAL confidence
    INTEGER latency_ms
    INTEGER is_unanswered
    INTEGER helpful
    INTEGER resolved_faq_id
    TEXT created_at
  }
  chat_sessions {
    TEXT user_id PK
    TEXT display_name
    TEXT picture_url
    TEXT mode
    TEXT reason
    TEXT requested_at
    TEXT expires_at
    INTEGER unread_count
    TEXT last_message
    TEXT last_message_at
    TEXT updated_at
  }
  chat_messages {
    INTEGER id PK
    TEXT user_id FK
    TEXT sender
    TEXT message_text
    TEXT created_at
  }
```

---

## ส่วนที่ 2: พจนานุกรมข้อมูล (Data Dictionary — 11 ตารางหลัก + 2 Views)

### ตารางที่ 1: `hospital_settings` (ตั้งค่าพื้นฐานโรงพยาบาลและข้อความด่วน)
เก็บข้อมูลกลางของโรงพยาบาลแบบ Key-Value เช่น ชื่อโรงพยาบาล เบอร์โทรศัพท์กลาง ที่อยู่ ลิงก์แผนที่ และรายการปุ่มข้อความตอบด่วนของเจ้าหน้าที่ (`staff_quick_replies`)

| ชื่อคอลัมน์ | ชนิดข้อมูล (SQLite / PG) | Key | Null | ค่าเริ่มต้น / รูปแบบ | คำอธิบาย |
|---|---|---|---|---|---|
| `key` | `TEXT` / `TEXT` | **PK** | NOT NULL | เช่น `hospital_name`, `main_phone`, `smc_phone`, `emergency_phone`, `maps_url`, `staff_quick_replies` | รหัสคีย์การตั้งค่า |
| `value` | `TEXT` / `TEXT` | — | NOT NULL | ข้อความ หรือ JSON String | ค่าของการตั้งค่านั้นๆ |
| `updated_at` | `TEXT` / `TIMESTAMPTZ` | — | NOT NULL | ISO-8601 (`NOW()`) | วันเวลาที่แก้ไขล่าสุด |

---

### ตารางที่ 2: `clinics` (ข้อมูลคลินิกและแผนกให้บริการ — 14 แผนก)
ตารางหลักเก็บข้อมูลคลินิกทั้งหมดของโรงพยาบาลกาฬสินธุ์ เช่น ห้องฉุกเฉิน ER, ผู้ป่วยนอก OPD, คลินิกพิเศษนอกเวลา SMC, ทันตกรรม, จักษุ, ฝากครรภ์ ฯลฯ

| ชื่อคอลัมน์ | ชนิดข้อมูล (SQLite / PG) | Key | Null | ค่าเริ่มต้น / ขอบเขตค่า | คำอธิบาย |
|---|---|---|---|---|---|
| `id` | `TEXT` / `TEXT` | **PK** | NOT NULL | รูปแบบ `^[a-z0-9-]+$` (เช่น `er`, `opd`, `smc`, `dental`) | รหัสอ้างอิงคลินิก |
| `code` | `TEXT` / `TEXT` | **UK** | NOT NULL | เช่น `ER`, `OPD`, `SMC`, `DENT` | รหัสย่อคลินิก (ห้ามซ้ำ) |
| `name_th` | `TEXT` / `TEXT` | — | NOT NULL | — | ชื่อคลินิกเต็มภาษาไทย |
| `short_name_th` | `TEXT` / `TEXT` | — | NOT NULL | — | ชื่อสั้นสำหรับแสดงบนปุ่ม LINE และการ์ด |
| `category` | `TEXT` / `TEXT` | — | NOT NULL | `emergency`, `general`, `smc`, `specialty`, `support` | หมวดหมู่คลินิก |
| `aliases_json` | `TEXT` / `JSONB` | — | NOT NULL | `'[]'` | คำพ้องภาษาพูด (เช่น `["หมอฟัน","ถอนฟัน","ขูดหินปูน"]`) ให้บอทจับเจตนาแม่นยำ |
| `building` | `TEXT` / `TEXT` | — | NOT NULL | `''` | อาคารและชั้นที่ตั้ง |
| `phone_ext` | `TEXT` / `TEXT` | — | NOT NULL | `''` | เบอร์โทรศัพท์ต่อภายใน |
| `direct_phone` | `TEXT` / `TEXT` | — | NOT NULL | `''` | เบอร์สายตรง (ถ้ามี) |
| `is_24h` | `INTEGER` / `BOOLEAN` | — | NOT NULL | `0` (`FALSE`) | `1` = เปิดตลอด 24 ชม. ทุกวันไม่เว้นวันหยุด |
| `holiday_policy` | `TEXT` / `TEXT` | — | NOT NULL | `closed`, `open_24h`, `weekend_hours`, `custom` | นโยบายการเปิดทำการในวันหยุดนักขัตฤกษ์ |
| `notes_th` | `TEXT` / `TEXT` | — | NOT NULL | `''` | คำแนะนำเพิ่มเติมสำหรับผู้ป่วย |
| `verified` | `INTEGER` / `BOOLEAN` | — | NOT NULL | `0` (`FALSE`) | `1` = เจ้าหน้าที่ตรวจสอบยืนยันข้อมูลแล้ว |
| `is_active` | `INTEGER` / `BOOLEAN` | — | NOT NULL | `1` (`TRUE`) | `1` = เปิดแสดงผลให้บอทตอบ, `0` = ซ่อนชั่วคราว |
| `sort_order` | `INTEGER` / `INTEGER` | — | NOT NULL | `100` | ลำดับการเรียงแสดงผลในการ์ดและตาราง |
| `updated_at` | `TEXT` / `TIMESTAMPTZ` | — | NOT NULL | ISO-8601 | วันเวลาแก้ไขล่าสุด |

- **Index:** `idx_clinics_active_sort (is_active, sort_order, name_th)`

---

### ตารางที่ 3: `clinic_schedules` (ตารางเวลาเปิด-ปิดรายวันและเวลาตัดบัตรคิว)
เก็บช่วงเวลาให้บริการของแต่ละคลินิก (1 คลินิกมีได้หลายรอบต่อวัน เช่น รอบเช้า + รอบบ่าย หรือรอบนอกเวลา)

| ชื่อคอลัมน์ | ชนิดข้อมูล (SQLite / PG) | Key | Null | ค่าเริ่มต้น / ขอบเขตค่า | คำอธิบาย |
|---|---|---|---|---|---|
| `id` | `INTEGER` / `SERIAL` | **PK** | NOT NULL | Auto Increment | รหัสลำดับรอบเวลา |
| `clinic_id` | `TEXT` / `TEXT` | **FK** | NOT NULL | อ้างอิง `clinics(id)` (`ON DELETE CASCADE`) | รหัสคลินิกเจ้าของตารางเวลา |
| `day_of_week` | `INTEGER` / `INTEGER` | — | NOT NULL | `0`=อา., `1`=จ., ..., `6`=ส., `7`=วันหยุดนักขัตฤกษ์ (`custom`) | วันในสัปดาห์ |
| `session_label` | `TEXT` / `TEXT` | — | NOT NULL | `''` (เช่น `ในเวลาราชการ`, `รอบเช้า`, `คลินิกนอกเวลา (เย็น)`) | ชื่อรอบการตรวจ |
| `open_time` | `TEXT` / `TEXT` | — | NOT NULL | `HH:MM` (24 ชม. เช่น `08:00`) | เวลาเริ่มให้บริการ |
| `close_time` | `TEXT` / `TEXT` | — | NOT NULL | `HH:MM` (ต้องมากกว่า `open_time`) | เวลาปิดให้บริการ |
| `last_reg_time` | `TEXT` / `TEXT` | — | NULL | `HH:MM` หรือ `NULL` | เวลาปิดรับบัตรคิว (ใช้คำนวณสถานะ 🟡 ปิดรับบัตรคิวแล้ว) |
| `is_closed` | `INTEGER` / `BOOLEAN` | — | NOT NULL | `0` (`FALSE`) | `1` = ระบุว่าปิดทำการในวันนั้น |

- **Index:** `idx_clinic_schedules_lookup (clinic_id, day_of_week)`

---

### ตารางที่ 4: `holidays` (ปฏิทินวันหยุดราชการไทย พ.ศ. 2569–2570)
เก็บวันหยุดนักขัตฤกษ์และวันหยุดชดเชยเพื่อให้ `ScheduleEngine` คำนวณการหยุดทำการและรอบเปิดถัดไปได้อย่างแม่นยำ

| ชื่อคอลัมน์ | ชนิดข้อมูล (SQLite / PG) | Key | Null | ค่าเริ่มต้น / รูปแบบ | คำอธิบาย |
|---|---|---|---|---|---|
| `date` | `TEXT` / `DATE` | **PK** | NOT NULL | `YYYY-MM-DD` (เช่น `2026-04-13`) | วันที่หยุดราชการ |
| `name_th` | `TEXT` / `TEXT` | — | NOT NULL | เช่น `วันสงกรานต์` | ชื่อวันหยุดภาษาไทย |
| `is_official_holiday` | `INTEGER` / `BOOLEAN` | — | NOT NULL | `1` (`TRUE`) | `1` = เป็นวันหยุดราชการทางการ |
| `notes_th` | `TEXT` / `TEXT` | — | NOT NULL | `''` | หมายเหตุเพิ่มเติม |
| `updated_at` | `TEXT` / `TIMESTAMPTZ` | — | NOT NULL | ISO-8601 | วันเวลาแก้ไขล่าสุด |

---

### ตารางที่ 5: `schedule_overrides` (ประกาศปิดพิเศษหรือเปลี่ยนเวลาเฉพาะวัน)
มีลำดับความสำคัญ **สูงสุด** เหนือตารางเวลาปกติและวันหยุด เพื่อรองรับเหตุฉุกเฉิน เช่น แพทย์ติดประชุม ปรับปรุงห้องตรวจ หรือเปิดรอบตรวจพิเศษ

| ชื่อคอลัมน์ | ชนิดข้อมูล (SQLite / PG) | Key | Null | ค่าเริ่มต้น / รูปแบบ | คำอธิบาย |
|---|---|---|---|---|---|
| `id` | `INTEGER` / `SERIAL` | **PK** | NOT NULL | Auto Increment | รหัสลำดับรายการพิเศษ |
| `clinic_id` | `TEXT` / `TEXT` | **FK** | NULL | อ้างอิง `clinics(id)` (`ON DELETE CASCADE`); `NULL` = มีผลทั้งโรงพยาบาล (ยกเว้นแผนก 24 ชม.) | คลินิกที่มีผลบังคับใช้ |
| `date` | `TEXT` / `DATE` | — | NOT NULL | `YYYY-MM-DD` | วันที่ที่ต้องการบังคับใช้ |
| `is_closed` | `INTEGER` / `BOOLEAN` | — | NOT NULL | `1` (`TRUE`) | `1` = ปิดทำการเฉพาะวันนี้, `0` = เปิดทำการตามเวลาพิเศษด้านล่าง |
| `open_time` | `TEXT` / `TEXT` | — | NULL | `HH:MM` (ใช้เมื่อ `is_closed = 0`) | เวลาเปิดพิเศษ |
| `close_time` | `TEXT` / `TEXT` | — | NULL | `HH:MM` (ใช้เมื่อ `is_closed = 0`) | เวลาปิดพิเศษ |
| `last_reg_time` | `TEXT` / `TEXT` | — | NULL | `HH:MM` | เวลาปิดรับบัตรคิวพิเศษ |
| `reason_th` | `TEXT` / `TEXT` | — | NOT NULL | — | สาเหตุที่จะแสดงให้ผู้ป่วยเห็นในการ์ด LINE |
| `created_at` | `TEXT` / `TIMESTAMPTZ` | — | NOT NULL | ISO-8601 | วันเวลาที่บันทึก |

- **Index:** `idx_overrides_date (date, clinic_id)`

---

### ตารางที่ 6: `announcements` (ประกาศแจ้งเตือนผู้ป่วยตามช่วงวันที่)
ข้อความข่าวสารที่จะแนบเข้ากับการ์ดคำตอบของบอทอัตโนมัติในช่วงวันที่กำหนด

| ชื่อคอลัมน์ | ชนิดข้อมูล (SQLite / PG) | Key | Null | ค่าเริ่มต้น / ขอบเขตค่า | คำอธิบาย |
|---|---|---|---|---|---|
| `id` | `INTEGER` / `SERIAL` | **PK** | NOT NULL | Auto Increment | รหัสประกาศ |
| `title_th` | `TEXT` / `TEXT` | — | NOT NULL | — | หัวข้อประกาศ |
| `body_th` | `TEXT` / `TEXT` | — | NOT NULL | — | รายละเอียดประกาศ |
| `severity` | `TEXT` / `TEXT` | — | NOT NULL | `info`, `warning`, `urgent` | ระดับความสำคัญ (ใช้จัดลำดับและสีป้ายแจ้งเตือน) |
| `clinic_id` | `TEXT` / `TEXT` | **FK** | NULL | อ้างอิง `clinics(id)` (`ON DELETE SET NULL`); `NULL` = แสดงทุกคลินิก | ผูกประกาศเฉพาะคลินิก |
| `start_date` | `TEXT` / `DATE` | — | NOT NULL | `YYYY-MM-DD` | วันเริ่มแสดงประกาศ |
| `end_date` | `TEXT` / `DATE` | — | NOT NULL | `YYYY-MM-DD` (`>= start_date`) | วันสิ้นสุดการแสดงประกาศ |
| `is_active` | `INTEGER` / `BOOLEAN` | — | NOT NULL | `1` (`TRUE`) | เปิด/ปิดการแสดงผล |
| `updated_at` | `TEXT` / `TIMESTAMPTZ` | — | NOT NULL | ISO-8601 | วันเวลาแก้ไขล่าสุด |

- **Index:** `idx_announcements_dates (is_active, start_date, end_date)`

---

### ตารางที่ 7: `faqs` (คลังความรู้คำถามที่พบบ่อยสำหรับ Smart Search BM25)
เก็บคำถาม–คำตอบที่โรงพยาบาลรับรอง เพื่อให้ Stage 2 ตอบได้ทันทีใน `< 30 ms` โดยไม่พึ่งพา AI ภายนอก

| ชื่อคอลัมน์ | ชนิดข้อมูล (SQLite / PG) | Key | Null | ค่าเริ่มต้น / ขอบเขตค่า | คำอธิบาย |
|---|---|---|---|---|---|
| `id` | `INTEGER` / `SERIAL` | **PK** | NOT NULL | Auto Increment | รหัสคำถาม FAQ |
| `category` | `TEXT` / `TEXT` | — | NOT NULL | `hours`, `visiting`, `rights`, `documents`, `contact`, `location`, `general` | หมวดหมู่คำถาม |
| `question_th` | `TEXT` / `TEXT` | — | NOT NULL | — | หัวข้อคำถามภาษาไทย |
| `keywords_json` | `TEXT` / `JSONB` | — | NOT NULL | `'[]'` | คำสำคัญ/คำพ้องที่ใช้เป็น Anchor จับคะแนนค้นหา BM25 |
| `answer_th` | `TEXT` / `TEXT` | — | NOT NULL | — | คำตอบฉบับเต็มที่ส่งให้ผู้ป่วย |
| `related_clinic_id` | `TEXT` / `TEXT` | **FK** | NULL | อ้างอิง `clinics(id)` (`ON DELETE SET NULL`) | คลินิกที่เกี่ยวข้อง (ใช้สร้างปุ่มลัดเช็คเวลาคลินิกต่อทันที) |
| `verified` | `INTEGER` / `BOOLEAN` | — | NOT NULL | `0` (`FALSE`) | `1` = ผ่านการตรวจสอบแล้ว |
| `is_active` | `INTEGER` / `BOOLEAN` | — | NOT NULL | `1` (`TRUE`) | สถานะเปิดใช้งานในดัชนีค้นหา |
| `updated_at` | `TEXT` / `TIMESTAMPTZ` | — | NOT NULL | ISO-8601 | วันเวลาแก้ไขล่าสุด |

- **Indexes:** `idx_faqs_active_cat (is_active, category)`, `idx_faqs_verified (verified)`

---

### ตารางที่ 8: `processed_events` (ป้องกันการประมวลผล Webhook ซ้ำ / Idempotency)
บันทึก `webhookEventId` ของ LINE ที่ประมวลผลแล้ว เพื่อป้องกันไม่ให้บอทตอบซ้ำกรณี LINE ส่งซ้ำ (Redelivery) ระบบลบรายการเก่าเกิน 48 ชม. อัตโนมัติ

| ชื่อคอลัมน์ | ชนิดข้อมูล (SQLite / PG) | Key | Null | ค่าเริ่มต้น / รูปแบบ | คำอธิบาย |
|---|---|---|---|---|---|
| `event_id` | `TEXT` / `TEXT` | **PK** | NOT NULL | LINE `webhookEventId` | รหัส Event ที่ไม่ซ้ำกันจาก LINE Platform |
| `received_at` | `TEXT` / `TIMESTAMPTZ` | — | NOT NULL | ISO-8601 | วันเวลาที่รับ Event |

- **Index:** `idx_processed_events_time (received_at)`

---

### ตารางที่ 9: `interaction_logs` (บันทึกสถิติการสนทนาและความพึงพอใจ — PDPA Safe)
เก็บสถิติการทำงานของ Hybrid Engine, ความเร็ว (Latency), ผลประเมินความพึงพอใจ และกล่องคำถามที่บอทยังไม่มั่นใจ (`Unanswered Inbox`) โดย **ไม่เก็บ LINE User ID จริง** แต่แฮชด้วย SHA-256 และลบอัตโนมัติตามนโยบาย PDPA (`30` วัน)

| ชื่อคอลัมน์ | ชนิดข้อมูล (SQLite / PG) | Key | Null | ค่าเริ่มต้น / ขอบเขตค่า | คำอธิบาย |
|---|---|---|---|---|---|
| `id` | `INTEGER` / `SERIAL` | **PK** | NOT NULL | Auto Increment | รหัสบันทึกการสนทนา |
| `channel` | `TEXT` / `TEXT` | — | NOT NULL | `line`, `simulator` | ช่องทางที่มาของคำถาม |
| `user_hash` | `TEXT` / `TEXT` | — | NOT NULL | SHA-256 ย่อ 16 ตัวอักษร | รหัสผู้ใช้แบบไม่ระบุตัวตน (PDPA Anonymized) |
| `query_text` | `TEXT` / `TEXT` | — | NOT NULL | สูงสุด 500 ตัวอักษร | ข้อความที่ผู้ใช้พิมพ์ถาม |
| `stage_used` | `TEXT` / `TEXT` | — | NOT NULL | `STAGE_0_EMERGENCY`, `STAGE_1_POSTBACK`, `STAGE_1_SCHEDULE`, `STAGE_2_FAQ`, `STAGE_3_AI`, `HUMAN_HANDOVER`, `FALLBACK` | ชั้นสมองกลที่ตอบคำถาม |
| `intent` | `TEXT` / `TEXT` | — | NOT NULL | `''` (เช่น `CHECK_OPEN_NOW`, `CLINIC_SCHEDULE:dental`) | เจตนาที่ระบบวิเคราะห์ได้ |
| `confidence` | `REAL` / `REAL` | — | NOT NULL | `1.0` (`0.0` – `1.0`) | คะแนนความมั่นใจของคำตอบ |
| `latency_ms` | `INTEGER` / `INTEGER` | — | NOT NULL | หน่วยมิลลิวินาที (ms) | เวลาที่ใช้ในการประมวลผล |
| `is_unanswered` | `INTEGER` / `BOOLEAN` | — | NOT NULL | `0` (`FALSE`) | `1` = ส่งเข้ากล่องรอนำเข้า FAQ (Unanswered Inbox) |
| `helpful` | `INTEGER` / `BOOLEAN` | — | NULL | `1`=ช่วยได้, `0`=ไม่ช่วย, `NULL`=ยังไม่กดประเมิน | ผลโหวตความพึงพอใจจากผู้ใช้ |
| `resolved_faq_id` | `INTEGER` / `INTEGER` | — | NULL | รหัส `faqs.id` เมื่อเจ้าหน้าที่แปลงเป็น FAQ แล้ว | อ้างอิง FAQ ที่ถูกสร้างแก้ปัญหานี้ |
| `created_at` | `TEXT` / `TIMESTAMPTZ` | — | NOT NULL | ISO-8601 | วันเวลาที่เกิดคำถาม |

- **Indexes:** `idx_interaction_logs_created (created_at)`, `idx_interaction_logs_unanswered (is_unanswered, resolved_faq_id)`

---

### ตารางที่ 10: `chat_sessions` (สถานะห้องแชทสดและโหมดส่งต่อเจ้าหน้าที่ Handover)
ควบคุมสถานะการสนทนาระหว่างบอทกับเจ้าหน้าที่ (`BOT` ↔ `HUMAN`) เก็บชื่อ/รูปโปรไฟล์ LINE จำนวนข้อความที่ยังไม่อ่าน และเวลาหมดอายุโหมดพนักงานอัตโนมัติ (120 นาที)

| ชื่อคอลัมน์ | ชนิดข้อมูล (SQLite / PG) | Key | Null | ค่าเริ่มต้น / ขอบเขตค่า | คำอธิบาย |
|---|---|---|---|---|---|
| `user_id` | `TEXT` / `TEXT` | **PK** | NOT NULL | LINE `userId` | รหัสผู้ใช้ LINE (ใช้ส่งข้อความ Push API กลับหาผู้ป่วย) |
| `display_name` | `TEXT` / `TEXT` | — | NOT NULL | `''` | ชื่อโปรไฟล์ LINE ของผู้ป่วย |
| `picture_url` | `TEXT` / `TEXT` | — | NOT NULL | `''` | ลิงก์รูปโปรไฟล์ LINE |
| `mode` | `TEXT` / `TEXT` | — | NOT NULL | `BOT`, `HUMAN` | โหมดปัจจุบัน (`HUMAN` = พักบอทให้เจ้าหน้าที่ตอบ) |
| `reason` | `TEXT` / `TEXT` | — | NOT NULL | `''` | สาเหตุที่เปลี่ยนโหมด |
| `requested_at` | `TEXT` / `TIMESTAMPTZ` | — | NULL | ISO-8601 | เวลาที่ขอคุยกับเจ้าหน้าที่ |
| `expires_at` | `TEXT` / `TIMESTAMPTZ` | — | NULL | ISO-8601 (+120 นาทีจากข้อความล่าสุด) | เวลาคืนสิทธิ์ให้บอทดูแลต่ออัตโนมัติ |
| `unread_count` | `INTEGER` / `INTEGER` | — | NOT NULL | `0` | จำนวนข้อความใหม่ที่เจ้าหน้าที่ยังไม่ได้อ่าน |
| `last_message` | `TEXT` / `TEXT` | — | NOT NULL | `''` (สูงสุด 180 ตัวอักษร) | ข้อความตัวอย่างล่าสุดในรายการ Inbox |
| `last_message_at` | `TEXT` / `TIMESTAMPTZ` | — | NOT NULL | ISO-8601 | เวลาข้อความล่าสุด |
| `updated_at` | `TEXT` / `TIMESTAMPTZ` | — | NOT NULL | ISO-8601 | เวลาอัปเดตสถานะล่าสุด |

- **Indexes:** `idx_chat_sessions_mode (mode, last_message_at DESC)`, `idx_chat_sessions_last_msg (last_message_at DESC)`

---

### ตารางที่ 11: `chat_messages` (ประวัติบทสนทนาสดระหว่างผู้ป่วย บอท และเจ้าหน้าที่)
เก็บรายละเอียดข้อความทุกฟองแชทที่แสดงในหน้า Live Chat ของ Admin Console ลบข้อความเก่าเกิน `30` วันอัตโนมัติตามหลัก PDPA

| ชื่อคอลัมน์ | ชนิดข้อมูล (SQLite / PG) | Key | Null | ค่าเริ่มต้น / ขอบเขตค่า | คำอธิบาย |
|---|---|---|---|---|---|
| `id` | `INTEGER` / `SERIAL` | **PK** | NOT NULL | Auto Increment | รหัสลำดับข้อความ |
| `user_id` | `TEXT` / `TEXT` | **FK** | NOT NULL | อ้างอิง `chat_sessions(user_id)` (`ON DELETE CASCADE`) | เจ้าของห้องแชท |
| `sender` | `TEXT` / `TEXT` | — | NOT NULL | `user`, `bot`, `staff` | ผู้ส่งข้อความ (ผู้ป่วย / บอทอัตโนมัติ / เจ้าหน้าที่) |
| `message_text` | `TEXT` / `TEXT` | — | NOT NULL | สูงสุด 2,000 ตัวอักษร | เนื้อหาข้อความ |
| `created_at` | `TEXT` / `TIMESTAMPTZ` | — | NOT NULL | ISO-8601 | วันเวลาที่ส่งข้อความ |

- **Indexes:** `idx_chat_messages_user (user_id, id DESC)`, `idx_chat_messages_sender_id (sender, id DESC)` *(ทำให้แจ้งเตือนแชทใหม่ทุก 3 วินาทีเร็วระดับ O(1))*, `idx_chat_messages_created (created_at)`

---

### มุมมองรายงานสำเร็จรูปใน PostgreSQL 17 (SQL Views สำหรับ DBeaver / BI)
1. **`v_clinic_weekly_hours`**: รวมตาราง `clinics` + `clinic_schedules` พร้อมแปลงเลขวันเป็นภาษาไทย (`อาทิตย์`–`เสาร์`) เรียงตามลำดับคลินิกและเวลาเปิด พร้อม Export รายงานตารางแพทย์ได้ทันที
2. **`v_active_human_chats`**: กรองเฉพาะห้องแชทที่อยู่ในโหมดพนักงาน (`HUMAN`) หรือยังมีข้อความค้างอ่าน (`unread_count > 0`) เรียงตามความเร่งด่วน

---

## ส่วนที่ 3: สถาปัตยกรรมและหน้าที่ของทุกโมดูลในระบบ

```mermaid
flowchart TD
  LINE["LINE OA Users (@723xuwzk)"] -->|HTTPS Webhook| CF["Cloudflare Tunnel / HTTPS"]
  CF --> WH["webhook.routes.ts (HMAC + Dedup)"]
  WH --> ENG["HybridBotEngine"]
  ENG --> S0["Stage 0: Emergency Guard 1669 (<5ms)"]
  ENG --> HM["Handover Guard (HUMAN Mode Silent)"]
  ENG --> S1["Stage 1: Intent Router + Real-Time Schedule Engine"]
  ENG --> S2["Stage 2: Thai Tokenizer + BM25 FAQ Index"]
  ENG --> S3["Stage 3: Grounded Gemini AI + Circuit Breaker"]
  S0 & S1 & S2 & S3 --> FLEX["Flex Builders & Quick Replies"]
  FLEX --> LINE
  STAFF["เจ้าหน้าที่ รพ.กาฬสินธุ์"] --> NEXT["Next.js 15 Admin Control Center (/admin)"]
  NEXT --> API["admin.routes.ts (Auth + CSRF + Zod)"]
  API --> DB[("SQLite WAL + PostgreSQL 17 Mirror")]
  ENG --> DB
```

### 1. โมดูลแกนหลักและการตั้งค่า (Core Server & Config)
| ไฟล์ / โมดูล | หน้าที่การทำงานหลัก |
|---|---|
| `src/server.ts` | จุดเริ่มต้นโปรแกรม เปิด Fastify HTTP Server บนพอร์ต `3000` พร้อมระบบ Graceful Shutdown (`SIGINT`/`SIGTERM`) ปิดฐานข้อมูลอย่างปลอดภัย |
| `src/app.ts` | ประกอบระบบทั้งหมด (Dependency Injection): ตั้งค่า Security Headers (CSP, X-Frame-Options, nosniff), เชื่อม Webhook + Admin API + Health Routes, เสิร์ฟ Next.js Static Export พร้อม `Immutable Cache` 1 ปี และรันงานบำรุงรักษาอัตโนมัติทุก 6 ชม. (PDPA Prune + Daily Backup + DB Optimize) |
| `src/config/env.ts` | โหลด `.env` และตรวจสอบชนิดข้อมูลตัวแปรสภาพแวดล้อมทั้งหมดด้วย `Zod` ป้องกันการตั้งค่าผิดพลาดตั้งแต่เริ่มรัน |
| `src/config/runtime-status.ts` | อ่านสถานะระบบ 24/7 (`data/runtime-status.json`) และตรวจสอบว่าติดตั้ง Windows Startup ไว้แล้วหรือไม่ |

### 2. โมดูลจัดการฐานข้อมูล (Database & Repositories Layer)
| ไฟล์ / โมดูล | หน้าที่การทำงานหลัก |
|---|---|
| `src/db/client.ts` | ควบคุม `node:sqlite` (`DatabaseSync`), ปรับจูน PRAGMA (`WAL`, `mmap_size 64MB`, `cache_size 16MB`), จัดการ `BEGIN IMMEDIATE` Transaction, ตรวจสุขภาพ (`getStats`) และปรับจูนฐานข้อมูลออนไลน์ (`optimize` / `VACUUM`) |
| `src/db/schema.ts` | นิยามโครงสร้าง 11 ตาราง, Foreign Keys (`CASCADE`/`SET NULL`) และ B-Tree Indexes ทั้งหมด |
| `src/db/seed.ts` & `run-seed.ts` | เติมข้อมูลตั้งต้นโรงพยาบาลกาฬสินธุ์ (14 คลินิก, 81 รอบเวลา, 43 วันหยุดราชการ 2569–2570, FAQ พื้นฐาน และข้อมูลติดต่อ) เมื่อฐานข้อมูลว่างเปล่า |
| `src/db/index.ts` | รวม Repositories ทั้ง 6 ตัวเป็น `DatabaseContext` พร้อมฟังก์ชัน `exportBackup()` และ `restoreBackup()` แบบ Atomic Transaction |
| `src/db/backup.ts` | สำรองข้อมูลทั้งหมดเป็นไฟล์ `.json` รายวันแบบ Atomic Write (`.tmp` → rename) และลบไฟล์เก่าเกิน `BACKUP_RETENTION_DAYS` (14 วัน) |
| `src/db/repositories/clinic.repo.ts` | CRUD คลินิก, แทนที่ตารางเวลารายสัปดาห์ และจัดการ `schedule_overrides` |
| `src/db/repositories/holiday.repo.ts` | CRUD ปฏิทินวันหยุดราชการและดึงวันหยุดที่กำลังจะถึง |
| `src/db/repositories/knowledge.repo.ts` | CRUD ประกาศแจ้งเตือน (`announcements`) และคำถามพบบ่อย (`faqs`) |
| `src/db/repositories/handover.repo.ts` | จัดการห้องแชทสด `BOT` ↔ `HUMAN`, ต่ออายุโหมดพนักงานอัตโนมัติ, นับ Unread, แคชโปรไฟล์ LINE และลบแชทเก่าเกิน 30 วัน (PDPA) |
| `src/db/repositories/analytics.repo.ts` | ป้องกัน Event ซ้ำ (`claimWebhookEvent`), แฮช `user_id` ด้วย SHA-256, บันทึก Log, รวมสถิติ Dashboard ใน 1 SQL Scan และจัดการ Unanswered Inbox |
| `src/db/repositories/settings.repo.ts` | อ่าน/บันทึกข้อมูลโปรไฟล์โรงพยาบาลและข้อความตอบด่วนของเจ้าหน้าที่ |

### 3. โมดูลสมองกล 4-Stage Hybrid Engine (Domain Layer)
| ไฟล์ / โมดูล | หน้าที่การทำงานหลัก |
|---|---|
| `src/domain/bot/hybrid.engine.ts` | **ศูนย์กลางการตัดสินใจ:** เรียงลำดับการทำงาน Stage 0 → Human Handover Guard → Stage 1 → Stage 2 → Stage 3 → Safe Fallback พร้อมบันทึกสถิติและเวลาประมวลผลทุกครั้ง |
| `src/domain/bot/intent.router.ts` | แยกแยะเจตนาจากข้อความภาษาไทยและ Postback Data (เช่น เช็คเปิดตอนนี้, ถามรายคลินิก, ดูวันหยุด, ขอคุยเจ้าหน้าที่, กลับไปใช้บอท, โหวตความพึงพอใจ) |
| `src/domain/guardrails/emergency.guard.ts` | **Stage 0 Safety Guard (`< 5 ms`):** ตรวจจับคำวิกฤตทางการแพทย์ (เจ็บหน้าอก, หมดสติ, หายใจไม่ออก, ชัก, เลือดออกมาก ฯลฯ) และแจ้งเตือนโทร `1669` ทันทีแม้จะอยู่ในโหมดพักบอท |
| `src/domain/guardrails/rate-limiter.ts` | Sliding-Window Rate Limiter ป้องกันสแปมข้อความ LINE (20 ครั้ง/นาที/ผู้ใช้) และป้องกันการเดารหัสผ่านหน้า Admin |
| `src/domain/time/bangkok-clock.ts` | จัดการเวลาประเทศไทย (`Asia/Bangkok`, พ.ศ.) แม่นยำแม้เซิร์ฟเวอร์ตั้งเวลาเป็น UTC |
| `src/domain/time/thai-date-parser.ts` | แปลงภาษาพูดไทยเกี่ยวกับวันเวลา ("วันนี้", "พรุ่งนี้", "มะรืน", "วันเสาร์", "เสาร์อาทิตย์", "วันสงกรานต์", "วันที่ 15") เป็นวันที่ `YYYY-MM-DD` |
| `src/domain/schedule/schedule.engine.ts` | **Stage 1 Real-Time Engine:** คำนวณสถานะสด 5 ระดับ (`OPEN_24H`, `OPEN`, `OPEN_ON_DATE`, `REGISTRATION_CLOSED`, `CLOSED`) พร้อมไล่หา **รอบเปิดถัดไป** ข้ามวันหยุดและ Override ได้สูงสุด 30 วัน |
| `src/domain/search/thai-tokenizer.ts` | ตัดคำภาษาไทยด้วย `Intl.Segmenter('th')` ในตัว Node.js 22 พร้อมตาราง Normalize คำพ้องทางการแพทย์ |
| `src/domain/search/knowledge-index.ts` | **Stage 2 Smart Search:** ดัชนีค้นหา BM25 ในหน่วยความจำพร้อม Keyword Anchor Guard ป้องกันการจับคู่คำถามผิดเรื่อง |
| `src/domain/ai/gemini.service.ts` & `circuit-breaker.ts` | **Stage 3 Grounded AI (เสริมไม่บังคับ):** ส่งบริบทตารางเวลาสดให้ Gemini ตอบโดยห้ามแต่งข้อมูลเอง พร้อม Timeout 4.5 วินาที และ Circuit Breaker ตัดวงจรอัตโนมัติหาก API ขัดข้อง |

### 4. โมดูลเชื่อมต่อ LINE OA (LINE Messaging Layer)
| ไฟล์ / โมดูล | หน้าที่การทำงานหลัก |
|---|---|
| `src/line/line.client.ts` | เชื่อมต่อ `@line/bot-sdk`: ตรวจลายเซ็น `HMAC-SHA256`, ส่ง `replyMessage` (ฟรีไม่จำกัด), `pushMessage` (สำหรับเจ้าหน้าที่ตอบสด) และดึงชื่อ/รูปโปรไฟล์ LINE |
| `src/line/flex.builders.ts` | สร้าง **LINE Flex Message** สวยงามระดับแอปโรงพยาบาล (การ์ดฉุกเฉิน 1669, การ์ดสถานะสด, การ์ดรายละเอียดคลินิกพร้อมปุ่มโทร/แผนที่, การ์ดวันหยุด, การ์ดส่งต่อเจ้าหน้าที่) พร้อมตัวตัดความยาวปุ่มอัตโนมัติไม่เกิน 40 ตัวอักษร |
| `src/line/quick-replies.ts` | สร้างปุ่มตัวเลือกด่วนด้านล่างจอ LINE สูงสุด 13 ปุ่ม |
| `src/line/rich-menu.config.ts` | กำหนดพิกัด Rich Menu 6 ช่องขนาด `2500x1686 px` สำหรับผู้ป่วยกดใช้งานได้ใน 1 แตะ |

### 5. โมดูล API และความปลอดภัย (HTTP Routes Layer)
| ไฟล์ / โมดูล | หน้าที่การทำงานหลัก |
|---|---|
| `src/routes/webhook.routes.ts` | รับ POST `/webhook/line` ด้วย Raw-Body Parser เพื่อตรวจลายเซ็นตรงเป๊ะ ประมวลผล Batch แบบ Parallel (`Promise.allSettled`) และมีระบบ Fallback เป็นข้อความธรรมดาอัตโนมัติหาก Flex ผิดพลาด |
| `src/routes/admin.routes.ts` | REST API กว่า 30 Endpoints ภายใต้ `/admin/api/*` พร้อม Cookie HMAC Session (`httpOnly`, `sameSite: lax`), Login Brute-Force Lockout, CSRF Same-Origin Check และ Zod Validation เข้มงวดทุก Route |
| `src/routes/health.routes.ts` | Endpoint `/health` (Liveness) และ `/ready` (เช็คฐานข้อมูล SQLite, LINE Config, AI Circuit Breaker) |

### 6. โมดูลหน้าเว็บจัดการระบบ Next.js 15 (Frontend Layer — `web/`)
| ไฟล์ / โมดูล | หน้าที่การทำงานหลัก |
|---|---|
| `web/src/app/layout.tsx` & `globals.css` | วางโครง Theme Obsidian Dark / Crisp Daylight แบบ Zero-FOUC (ไม่กระพริบสีตอนเปิด), `color-scheme`, ฟอนต์ไทยคมชัด และฟิสิกส์ปุ่มกด (`pressable`) |
| `web/src/app/page.tsx` | โครงหลัก 5 Workspaces พร้อม `next/dynamic` Code-Splitting (ลดไฟล์หน้าแรก 58.4%), ระบบ Polling แจ้งเตือนแชทใหม่ทุก 3 วินาที + เสียงเตือน Web Audio, นาฬิกาไทยสด และคีย์ลัด `Ctrl+K` / `Alt+1..5` |
| `web/src/components/LoginScreen.tsx` | หน้าล็อกอินผู้ดูแลระบบพร้อมปุ่มสลับโหมดสี |
| `web/src/components/CommandPalette.tsx` | หน้าต่างค้นหาและสั่งการด่วนสไตล์ Raycast (`Ctrl+K`) |
| `web/src/components/OverviewView.tsx` | Bento Dashboard แสดงคลินิกเปิดสด, แถบ 24/7 Self-Healing, ปุ่มยืนยันข้อมูลทั้งหมด 1 คลิก และสัดส่วนการทำงาน 4-Stage Engine |
| `web/src/components/LiveChatView.tsx` | ศูนย์แชทสด Split-Screen แบบ **0 ms Optimistic UI**, พิมพ์ `Enter` ส่งทันที, ปุ่มข้อความด่วนปรับแต่งได้, ส่งการ์ดคลินิกสด 1 คลิก และปุ่มสลับ พักบอท ↔ คืนบอท |
| `web/src/components/ClinicsHoursView.tsx` | จัดการคลินิก 14 แห่ง + ตัวช่วยเติมตารางเวลา 1 คลิก, แจ้งปิดพิเศษเฉพาะวัน, ปฏิทินวันหยุด และประกาศแจ้งเตือน |
| `web/src/components/KnowledgeView.tsx` | จัดการคลัง FAQ และกล่อง Inbox แปลงคำถามที่ตอบไม่ได้เป็น FAQ ใหม่ทันที |
| `web/src/components/SystemSimView.tsx` | จำลองมือถือ LINE พร้อม Rich Menu 6 ช่อง + Time-Travel ข้ามวันเวลา, ตั้งค่าข้อมูล รพ., ตรวจสุขภาพ 11 ตารางฐานข้อมูล, ปุ่ม Optimize 1 คลิก และสำรอง/กู้คืน JSON |
| `web/src/lib/api.ts` & `types.ts` | ตัวเรียก API กลาง (จัดการ 401 Session หมดอายุอัตโนมัติ), เสียงแจ้งเตือน Web Audio, ตัวสรุปเวลาคลินิก และ TypeScript Interfaces |

### 7. โมดูลสคริปต์ปฏิบัติการ 24 ชม. และฐานข้อมูล (`scripts/` & `.github/`)
| ไฟล์ / โมดูล | หน้าที่การทำงานหลัก |
|---|---|
| `scripts/ops/supervisor-24x7.ts` | ผู้คุมระบบ 24/7 ฟรี: เปิดและเฝ้าระวัง PostgreSQL 17 (`5432`) + Bot Server (`3000`) + Cloudflare Tunnel พร้อมซิงค์และ Verify LINE Webhook อัตโนมัติ รองรับโหมด `--ensure` |
| `scripts/ops/install-autostart.ps1` & `uninstall-autostart.ps1` | ติดตั้ง/ถอน Windows Startup + Windows Task Scheduler Watchdog ทุก 5 นาที + ตั้งค่าไม่ให้เครื่อง Sleep |
| `scripts/db/optimize-db.ts` | CLI ตรวจ Integrity, Foreign Keys, บีบอัด WAL, `ANALYZE`, `VACUUM` และสรุปจำนวนแถวทั้ง 11 ตาราง |
| `scripts/db/export-postgres.ts` & `setup-postgres-17.ps1` | ซิงค์ข้อมูลสดจาก SQLite ออกเป็นไฟล์ PostgreSQL 17 SQL พร้อมเปิดพอร์ต `5432` และนำเข้า `kalasin_hospital` สำหรับ DBeaver / pgAdmin 4 |
| `scripts/db/backup-db.ts` | สั่งสำรองข้อมูล JSON ทันทีผ่าน CLI |
| `scripts/line/check-line-setup.ts`, `set-webhook.ts`, `setup-richmenu.ts` | ชุดเครื่องมือตรวจสอบ LINE Token, ตั้งค่า Webhook และอัปโหลด Rich Menu 6 ช่อง |
| `.github/workflows/keep-alive-24x7.yml` | GitHub Actions ฟรีสำหรับ Ping `/health` ทุก 10 นาทีกรณีนำไปโฮสต์บน Render Free Plan |

### 8. โมดูลชุดทดสอบอัตโนมัติ (`tests/` — 10 ไฟล์ 42 ข้อทดสอบ)
- **Unit Tests (`tests/unit/`):** ทดสอบ Emergency 1669 Guard, Schedule Engine, Thai Date Parser, BM25 Knowledge Index และ AI Circuit Breaker
- **Integration Tests (`tests/integration/`):** ทดสอบ Hybrid Engine ครบ 4 ชั้น, LINE Webhook HMAC + Deduplication, Bot ↔ Staff Handover, Security Hardening (Brute-Force / CSRF / CSP / PDPA / Flex Fallback) และ Admin REST API + Database Optimizer
