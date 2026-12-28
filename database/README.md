# โครงสร้างฐานข้อมูลระบบ LINE OA โรงพยาบาลกาฬสินธุ์

ระบบใช้สถาปัตยกรรมฐานข้อมูลแบบ **Dual-Ready Architecture**:
1. **Runtime Primary Engine:** `SQLite 3 (WAL Mode + Memory-Mapped I/O)` ที่ `./data/hospital.sqlite` — ความเร็วระดับ `< 0.05 ms` ต่อคำสั่ง ไม่ต้องพึ่งเซอร์วิสภายนอกทำให้บอทเสถียร 100% ตลอด 24 ชม.
2. **BI / DBeaver / Enterprise PostgreSQL Mirror:** `PostgreSQL 17` (`database/postgresql/schema-and-seed.sql`) — ซิงค์ตารางทั้ง 11 ตาราง + `VIEW` วิเคราะห์ข้อมูลเข้า PostgreSQL 17 ได้ตลอดเวลาด้วยคำสั่ง `npm run db:export:pg` หรือดับเบิลคลิก `Setup-PostgreSQL-DB.bat`

---

## ER Diagram (11 Normalized Tables)

```mermaid
erDiagram
  clinics ||--o{ clinic_schedules : "มีตารางเวลา"
  clinics ||--o{ schedule_overrides : "แจ้งปิด/เวลาพิเศษ"
  clinics ||--o{ announcements : "ประกาศเฉพาะแผนก"
  clinics ||--o{ faqs : "คำถามที่เกี่ยวข้อง"
  chat_sessions ||--o{ chat_messages : "ประวัติข้อความ"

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
    INTEGER verified
    INTEGER is_active
    INTEGER sort_order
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
  }
  schedule_overrides {
    INTEGER id PK
    TEXT clinic_id FK
    TEXT date
    INTEGER is_closed
    TEXT open_time
    TEXT close_time
    TEXT reason_th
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
    INTEGER resolved_faq_id
    TEXT created_at
  }
  chat_sessions {
    TEXT user_id PK
    TEXT display_name
    TEXT mode
    INTEGER unread_count
    TEXT last_message
    TEXT last_message_at
    TEXT expires_at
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

## คำสั่งดูแลฐานข้อมูล

| คำสั่ง | หน้าที่ |
|---|---|
| `npm run db:optimize` | ตรวจสอบ Integrity + Foreign Keys + ทำ WAL Checkpoint + อัปเดตสถิติ Query Planner (`ANALYZE`) |
| `npm run db:optimize -- --vacuum` | จัดเรียงบล็อกพื้นที่ไฟล์ SQLite ใหม่ทั้งหมด (`VACUUM`) เพื่อลดขนาดไฟล์ |
| `npm run db:backup` | สำรองฐานข้อมูลทั้งหมดออกเป็นไฟล์ `.json` ใน `./backups/` |
| `npm run db:export:pg` | ส่งออกข้อมูลสดจาก SQLite ไปยัง `database/postgresql/schema-and-seed.sql` สำหรับ PostgreSQL 17 / DBeaver |
| `npm run db:seed` | เติมข้อมูลตั้งต้น (จะทำงานเฉพาะกรณีฐานข้อมูลว่างเปล่าเท่านั้น) |
