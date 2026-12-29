$StartupDir = [Environment]::GetFolderPath('Startup')
$VbsPath = Join-Path $StartupDir 'KalasinHospitalLineBot24x7.vbs'
$TaskName = 'KalasinHospitalLineBot24x7'

Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue

if (Test-Path $VbsPath) {
  Remove-Item -Force $VbsPath
}
Write-Host "✅ ยกเลิก Windows Startup และ Task Scheduler Watchdog เรียบร้อยแล้ว"
