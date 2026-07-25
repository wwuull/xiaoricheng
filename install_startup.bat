@echo off
chcp 65001 >nul
echo ========================================
echo   小日程 — 设置开机自启动
echo ========================================
echo.

set "TARGET=%~dp0dist\小日程.exe"
if not exist "%TARGET%" (
    echo [警告] 未找到 dist\小日程.exe
    echo 请先运行 build.bat 打包
    echo.
    pause
    exit /b 1
)

set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"

echo 创建开机启动快捷方式...
powershell -Command "$s=(New-Object -COM WScript.Shell).CreateShortcut('%STARTUP%\小日程.lnk'); $s.TargetPath='%TARGET%'; $s.WorkingDirectory='%~dp0dist'; $s.Save()"

if %errorlevel% equ 0 (
    echo [成功] 小日程已加入开机自启动！
    echo 快捷方式位置: %STARTUP%\小日程.lnk
) else (
    echo [失败] 请以管理员身份运行此脚本
)

echo.
echo 下次重启电脑，小日程将自动弹出。
pause
