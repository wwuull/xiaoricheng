@echo off
chcp 65001 >nul

:: 切换到脚本所在目录
cd /d "%~dp0"

echo ========================================
echo   日历代办 — 启动后端 + 浏览器
echo ========================================
echo.

:: 检查 Python
python --version >nul 2>&1
if %errorlevel% neq 0 (
    echo [错误] 未找到 Python，请先安装 Python 3
    pause
    exit /b 1
)

echo [1/2] 启动后端服务（端口 8765）...
start "日历代办-后端" /MIN python server.py

:: 等待服务就绪
echo [2/2] 等待服务就绪...
:wait
timeout /t 1 /nobreak >nul
curl -s http://127.0.0.1:8765/api/today >nul 2>&1
if %errorlevel% neq 0 goto wait

echo 服务已就绪，打开浏览器...
start http://127.0.0.1:8765

echo.
echo 浏览器已打开。关闭后端窗口即可停止服务。
echo.
pause
