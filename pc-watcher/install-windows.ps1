# 디지털노마드 AI 오피스 · 감시기 원클릭 설치 (Windows)
# 사용: PowerShell 에서
#   irm https://raw.githubusercontent.com/Jc2-Lee/AI-office/main/pc-watcher/install-windows.ps1 | iex
# 하는 일: ① 감시기 받기 ② PC 켤 때 자동 실행 등록 ③ 지금 바로 백그라운드 실행
# 지우기: irm https://raw.githubusercontent.com/Jc2-Lee/AI-office/main/pc-watcher/install-windows.ps1 | iex  대신
#         시작프로그램 폴더(Win+R → shell:startup)의 ai-office-watcher.vbs 삭제

$ErrorActionPreference = "Stop"
$Branch = if ($env:AI_OFFICE_BRANCH) { $env:AI_OFFICE_BRANCH } else { "main" }
$Raw    = "https://raw.githubusercontent.com/Jc2-Lee/AI-office/$Branch/pc-watcher/watch.mjs"
$Dir    = Join-Path $env:USERPROFILE "ai-office-watcher"
$Startup = [Environment]::GetFolderPath("Startup")
$Vbs    = Join-Path $Startup "ai-office-watcher.vbs"

Write-Host ""
Write-Host "== 디지털노마드 AI 오피스 · 감시기 설치 ==" -ForegroundColor Cyan

# 1) 필요한 프로그램 확인
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "✖ Node.js 가 없습니다. https://nodejs.org 에서 LTS 설치 후 PowerShell 을 새로 열고 다시 실행하세요." -ForegroundColor Red
  return
}
$hasClaude = [bool](Get-Command claude -ErrorAction SilentlyContinue)
$hasCodex  = [bool](Get-Command codex  -ErrorAction SilentlyContinue)
if (-not $hasClaude -and -not $hasCodex) {
  Write-Host "✖ claude(Claude Code) 나 codex(Codex CLI) 명령을 찾지 못했습니다. 설치·로그인 후 다시 실행하세요." -ForegroundColor Red
  return
}
Write-Host ("✔ Node {0} · Claude {1} · Codex {2}" -f (node -v), ($(if ($hasClaude) {"있음"} else {"없음"})), ($(if ($hasCodex) {"있음"} else {"없음"})))

# 2) 감시기 받기
New-Item -ItemType Directory -Force -Path $Dir | Out-Null
Invoke-WebRequest -UseBasicParsing -Uri $Raw -OutFile (Join-Path $Dir "watch.mjs")
Invoke-WebRequest -UseBasicParsing -Uri "https://raw.githubusercontent.com/Jc2-Lee/AI-office/$Branch/pc-watcher/task-console.mjs" -OutFile (Join-Path $Dir "task-console.mjs")
foreach ($file in @("package.json", "package-lock.json")) {
  Invoke-WebRequest -UseBasicParsing -Uri "https://raw.githubusercontent.com/Jc2-Lee/AI-office/$Branch/pc-watcher/$file" -OutFile (Join-Path $Dir $file)
}
npm.cmd ci --prefix $Dir --omit=dev --ignore-scripts --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { throw "실시간 수신 모듈 설치 실패" }
Write-Host "✔ 감시기 받음 → $Dir"

# 3) PC 켤 때 자동 실행 (창 없이 백그라운드, 기록은 watch.log)
$vbsText = @"
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = "$Dir"
sh.Run "cmd /c chcp 65001 >nul & node watch.mjs >> watch.log 2>&1", 0, False
"@
[IO.File]::WriteAllText($Vbs, $vbsText, [Text.Encoding]::Unicode)
Write-Host "✔ 시작프로그램 등록 → $Vbs"

# 4) 지금 바로 실행
Start-Process wscript.exe -ArgumentList "`"$Vbs`""
Start-Sleep -Seconds 6
$log = Join-Path $Dir "watch.log"
if (Test-Path $log) {
  Write-Host ""
  Write-Host "--- 최근 기록 ---" -ForegroundColor Cyan
  Get-Content $log -Encoding UTF8 -Tail 6
}
Write-Host ""
Write-Host "완료! 이제 앱에서 '@전원' 또는 '@GPT'로 호출하면 새 글을 수신합니다." -ForegroundColor Green
Write-Host "기록 보기:  notepad $log"
Write-Host "PC 절전이 켜져 있으면 멈춥니다 → 설정 > 시스템 > 전원 > 절전 '안 함'"
