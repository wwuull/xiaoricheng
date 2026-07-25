@echo off
chcp 65001 >nul
echo ========================================
echo   小日程 — 一键打包
echo ========================================
echo.

:: 检查 Python
python --version >nul 2>&1
if %errorlevel% neq 0 (
    echo [错误] 未找到 Python，请先安装 Python 3
    pause
    exit /b 1
)

:: 安装依赖
echo [1/4] 安装依赖...
python -m pip install pywebview pyinstaller pystray pillow --quiet
if %errorlevel% neq 0 (
    echo [错误] 依赖安装失败
    pause
    exit /b 1
)

:: 清理旧构建
echo [2/4] 清理旧构建...
if exist dist\小日程.exe del /q dist\小日程.exe
if exist build rmdir /s /q build
if exist __pycache__ rmdir /s /q __pycache__

:: 打包
echo [3/4] 打包为 exe（可能需要几分钟）...
pyinstaller --onefile --windowed ^
    --name "小日程" ^
    --add-data "web;web" ^
    --add-data "data.json;." ^
    --add-data "holidays.json;." ^
    --hidden-import pystray ^
    --hidden-import PIL ^
    --hidden-import PIL.Image ^
    --hidden-import PIL.ImageDraw ^
    --collect-all pystray ^
    --icon=NONE ^
    app.py

if %errorlevel% neq 0 (
    echo [错误] 打包失败
    pause
    exit /b 1
)

:: 完成
echo [4/4] 打包完成！
echo.
echo ========================================
echo   输出文件: dist\小日程.exe
echo ========================================
echo.
echo 双击 dist\小日程.exe 即可运行。
echo.
echo 提示：首次运行会自动在 %%APPDATA%%\小日程 创建数据目录。
echo.
pause
