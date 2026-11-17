@echo off
chcp 65001 >nul
title 目标行动 - 前端开发服务器
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo [错误] 没有找到 Node.js。
  echo 请先安装 Node.js 24（或 20.19 以上），再双击本脚本。
  echo 下载地址: https://nodejs.org/
  echo.
  pause
  exit /b 1
)

netstat -ano | findstr "LISTENING" | findstr ":5173" >nul
if not errorlevel 1 (
  echo 前端已经在运行，直接打开浏览器...
  start "" "http://localhost:5173/"
  exit /b 0
)

if not exist "node_modules" (
  echo 首次运行，正在安装依赖，可能需要几分钟...
  call npm install
  if errorlevel 1 (
    echo.
    echo [错误] 依赖安装失败，请检查网络后重试。
    pause
    exit /b 1
  )
)

echo 正在启动前端开发服务器，稍后会自动打开浏览器...
echo 停止服务器: 本窗口按 Ctrl+C，或直接关闭窗口
echo.
call npm run dev -- --open

echo.
echo 服务器已停止。
pause
