$StartupDir = [Environment]::GetFolderPath('Startup')
$VbsPath = Join-Path $StartupDir 'KalasinHospitalLineBot24x7.vbs'

if (Test-Path $VbsPath) {
  Remove-Item -Force $VbsPath
  Write-Host "✅ ยกเลิกการรันอัตโนมัติเมื่อเปิดเครื่องเรียบร้อยแล้ว"
} else {
  Write-Host "ℹ️ ไม่พบไฟล์ตั้งค่ารันอัตโนมัติใน Startup"
}
