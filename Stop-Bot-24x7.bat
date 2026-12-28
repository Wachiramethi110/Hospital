@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo กำลังหยุดระบบแชทบอทเบื้องหลังและพัก Task Watchdog ชั่วคราว...
schtasks /Delete /TN "KalasinHospitalLineBot24x7" /F >nul 2>&1
if exist "data\supervisor.pid" (
  for /f "usebackq tokens=*" %%p in ("data\supervisor.pid") do (
    taskkill /PID %%p /T /F >nul 2>&1
  )
  del /f /q "data\supervisor.pid" >nul 2>&1
)
echo ✅ หยุดระบบเบื้องหลังเรียบร้อยแล้ว (ดับเบิลคลิก Start-Bot-24x7.bat เพื่อเปิดโหมด 24 ชม. อีกครั้ง)
timeout /t 2 >nul
