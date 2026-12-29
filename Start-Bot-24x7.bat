@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo กำลังเปิดระบบแชทบอท รพ.กาฬสินธุ์ แบบรันเบื้องหลัง 24 ชั่วโมง (ฟรี 100%%)...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\run-24x7\enable-windows-autostart.ps1"
wscript.exe "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\KalasinHospitalLineBot24x7.vbs"
timeout /t 4 >nul
start "" "http://localhost:3000/admin/"
echo ✅ เปิดระบบเบื้องหลังเรียบร้อยแล้ว! สามารถปิดหน้าต่างนี้ได้เลย บอทจะทำงานต่อตลอด 24 ชม.
timeout /t 3 >nul
