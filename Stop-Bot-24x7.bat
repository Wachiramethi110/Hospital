@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo กำลังหยุดระบบแชทบอทเบื้องหลัง...
if exist "data\supervisor.pid" (
  for /f "usebackq tokens=*" %%p in ("data\supervisor.pid") do (
    taskkill /PID %%p /T /F >nul 2>&1
  )
  del /f /q "data\supervisor.pid" >nul 2>&1
)
echo ✅ หยุดระบบเบื้องหลังเรียบร้อยแล้ว
timeout /t 2 >nul
