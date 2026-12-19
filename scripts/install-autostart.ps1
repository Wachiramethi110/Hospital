$ErrorActionPreference = 'Stop'
$ProjectDir = Split-Path -Parent $PSScriptRoot
$StartupDir = [Environment]::GetFolderPath('Startup')
$VbsPath = Join-Path $StartupDir 'KalasinHospitalLineBot24x7.vbs'
$NodeExe = (Get-Command node).Source
$TsxCli = Join-Path $ProjectDir 'node_modules\tsx\dist\cli.mjs'
$SupScript = Join-Path $ProjectDir 'scripts\supervisor-24x7.ts'

# 1. Prevent Windows from going to sleep when plugged into AC power (essential for 24/7 bot hosting!)
try {
  powercfg /change standby-timeout-ac 0 | Out-Null
  powercfg /change hibernate-timeout-ac 0 | Out-Null
  Write-Host "✅ ตั้งค่าพลังงาน Windows: ไม่ให้เครื่องหลับเมื่อเสียบสายชาร์จ (24/7 Always-On)"
} catch {
  Write-Host "ℹ️ ไม่สามารถปรับค่า powercfg อัตโนมัติได้ กรุณาตั้ง Sleep = Never ในตั้งค่า Windows"
}

# 2. Create silent Windows Startup VBScript launcher (runs without any black CMD popup on login!)
$VbsContent = @"
Set WshShell = CreateObject("WScript.Shell")
WshShell.CurrentDirectory = "$ProjectDir"
WshShell.Run """$NodeExe"" --no-warnings ""$TsxCli"" ""$SupScript""", 0, False
"@

Set-Content -Path $VbsPath -Value $VbsContent -Encoding ASCII
Write-Host "✅ ติดตั้งระบบรันอัตโนมัติ 24 ชม. เมื่อเปิดเครื่องเรียบร้อย: $VbsPath"
