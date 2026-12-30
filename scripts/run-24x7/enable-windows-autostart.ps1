$ErrorActionPreference = 'Stop'
$ProjectDir = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$StartupDir = [Environment]::GetFolderPath('Startup')
$VbsPath = Join-Path $StartupDir 'KalasinHospitalLineBot24x7.vbs'
$TaskName = 'KalasinHospitalLineBot24x7'
$NodeExe = (Get-Command node).Source
$TsxCli = Join-Path $ProjectDir 'node_modules\tsx\dist\cli.mjs'
$SupScript = Join-Path $ProjectDir 'scripts\run-24x7\keep-bot-alive-24x7.ts'

# 1. Prevent Windows from sleeping when plugged into AC power
try {
  powercfg /change standby-timeout-ac 0 | Out-Null
  powercfg /change hibernate-timeout-ac 0 | Out-Null
  Write-Host "✅ ตั้งค่าพลังงาน Windows: ไม่ให้เครื่องหลับเมื่อเสียบสายชาร์จ (24/7 Always-On)"
} catch {
  Write-Host "ℹ️ ไม่สามารถปรับค่า powercfg อัตโนมัติได้ กรุณาตั้ง Sleep = Never ในตั้งค่า Windows"
}

# 2. Create silent Windows Startup VBScript launcher (--ensure makes it 100% safe & idempotent)
$VbsContent = @"
Set WshShell = CreateObject("WScript.Shell")
WshShell.CurrentDirectory = "$ProjectDir"
WshShell.Run """$NodeExe"" --no-warnings ""$TsxCli"" ""$SupScript"" --ensure", 0, False
"@

Set-Content -Path $VbsPath -Value $VbsContent -Encoding ASCII
Write-Host "✅ ติดตั้งสคริปต์เปิดอัตโนมัติพร้อม Windows: $VbsPath"

# 3. Register Windows Task Scheduler 5-minute Infinite Watchdog (runs on battery & AC, never expires, 0 UAC needed)
$Action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "`"$VbsPath`"" -WorkingDirectory $ProjectDir
$Trigger = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5)
$Settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Settings $Settings -Force | Out-Null
Write-Host "✅ ลงทะเบียน Windows Task Scheduler Watchdog ($TaskName) ตรวจเช็คและปลุกบอทอัตโนมัติทุก 5 นาทีตลอด 24 ชม."
