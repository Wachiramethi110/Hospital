$ErrorActionPreference = 'Stop'
$ProjectDir = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$PgBin = 'C:\Program Files\PostgreSQL\17\bin'
$PgData = Join-Path $ProjectDir 'data\postgres17'
$PgLog = Join-Path $ProjectDir 'data\postgres17.log'
$SqlFile = Join-Path $ProjectDir 'database\postgresql\schema-and-seed.sql'
$DbName = 'kalasin_hospital'
$PgPass = '1234'

Write-Host '=== ตั้งค่าและซิงค์ฐานข้อมูล PostgreSQL 17 (kalasin_hospital) ===' -ForegroundColor Cyan

# 0. Export latest live SQLite data to database/postgresql/schema-and-seed.sql
Push-Location $ProjectDir
try {
  Write-Host '1/4 กำลังดึงข้อมูลสดล่าสุดจาก SQLite...'
  npm run db:export:pg | Out-Host
} finally {
  Pop-Location
}

# 1. Initialize user-owned PostgreSQL 17 cluster in ./data/postgres17 (Zero UAC needed!)
if (!(Test-Path (Join-Path $PgData 'postgresql.conf'))) {
  Write-Host '2/4 กำลังสร้างฐานข้อมูล PostgreSQL 17 (data/postgres17)...'
  [System.IO.Directory]::CreateDirectory($PgData) | Out-Null
  $pwFile = Join-Path $ProjectDir 'data\.pg_pw_tmp'
  [System.IO.File]::WriteAllText($pwFile, $PgPass, [System.Text.Encoding]::ASCII)
  try {
    & (Join-Path $PgBin 'initdb.exe') -D $PgData -U postgres --pwfile=$pwFile -A scram-sha-256 -E UTF8 --locale=C | Out-Null
  } finally {
    if ([System.IO.File]::Exists($pwFile)) { [System.IO.File]::Delete($pwFile) }
  }
} else {
  Write-Host '2/4 พบคลัสเตอร์ PostgreSQL 17 (data/postgres17) แล้ว'
}

# 2. Ensure PostgreSQL 17 is listening on 127.0.0.1:5432
$listening = Get-NetTCPConnection -LocalPort 5432 -State Listen -ErrorAction SilentlyContinue
if (!$listening) {
  Write-Host '3/4 กำลังเปิดเซิร์ฟเวอร์ PostgreSQL 17 บนพอร์ต 5432...'
  & (Join-Path $PgBin 'pg_ctl.exe') -D $PgData -l $PgLog -o "-p 5432 -h localhost" start | Out-Host
  Start-Sleep -Seconds 2
} else {
  Write-Host '3/4 PostgreSQL 17 ทำงานอยู่บนพอร์ต 5432 แล้ว'
}

# 3. Create database kalasin_hospital & import all 11 tables + Views
$env:PGPASSWORD = $PgPass
$exists = & (Join-Path $PgBin 'psql.exe') -U postgres -h 127.0.0.1 -p 5432 -tAc "SELECT 1 FROM pg_database WHERE datname='$DbName'"
if ("$exists".Trim() -ne '1') {
  & (Join-Path $PgBin 'createdb.exe') -U postgres -h 127.0.0.1 -p 5432 -E UTF8 $DbName
  Write-Host "✅ สร้างฐานข้อมูล $DbName เรียบร้อย" -ForegroundColor Green
}

Write-Host "4/4 กำลังนำเข้าตารางทั้ง 13 ตาราง (รวมตาราง admins) + SQL Views เข้า $DbName..."
& (Join-Path $PgBin 'psql.exe') -U postgres -h 127.0.0.1 -p 5432 -d $DbName -v ON_ERROR_STOP=1 -f $SqlFile | Out-Null

Write-Host ''
Write-Host '🎉 พร้อมใช้งานทันทีใน DBeaver / pgAdmin 4!' -ForegroundColor Green
Write-Host '   Host     : localhost (หรือ 127.0.0.1)'
Write-Host '   Port     : 5432'
Write-Host "   Database : $DbName"
Write-Host '   Username : postgres'
Write-Host "   Password : $PgPass"
