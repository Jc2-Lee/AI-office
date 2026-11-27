@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 디지털노마드 AI 오피스 - 구독권 감시기 (창을 닫으면 멈춥니다)
node watch.mjs
pause
