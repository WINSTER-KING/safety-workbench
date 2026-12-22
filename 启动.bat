@echo off
chcp 936 >nul
cd /d "%~dp0"
title 个人安全工作台

echo.
echo   ==========================================
echo      个人安全工作台
echo   ==========================================
echo.

where node >nul 2>nul
if errorlevel 1 goto nonode

rem 上次没关干净的实例会占着单实例锁，新进程启动后会静默退出、
rem 把旧窗口调到前面，看起来就像"双击了没反应"或者"窗口是空白的"
rem 注意：findstr 必须写全路径。装过 Git 的机器上，PATH 里的
rem find.exe 是 Git 自带的 Unix 版，参数语法完全不同。
tasklist /fi "imagename eq electron.exe" 2>nul | "%SystemRoot%\System32\findstr.exe" /i "electron.exe" >nul
if not errorlevel 1 goto alreadyrunning

goto deps

:alreadyrunning
echo   检测到程序已经在运行，可能是上一次没关干净。
echo.
echo   如果那个窗口是空白的、或者没有反应，按任意键结束它并重新启动。
echo   如果想保留正在运行的那个，直接关掉本窗口即可。
echo.
pause >nul
taskkill /F /IM electron.exe >nul 2>nul
ping -n 2 127.0.0.1 >nul
echo   已清理，继续启动...
echo.

:deps
if not exist "node_modules" goto installdeps
if not exist "out" goto buildfirst
goto checkcache

:installdeps
echo   首次运行，正在安装依赖，大约需要一两分钟...
echo.
call npm install
if errorlevel 1 goto faildeps
echo.

:buildfirst
if not exist "out" (
    echo   首次运行，正在编译程序...
    call npm run build
    if errorlevel 1 goto failbuild
    echo.
)

:checkcache
rem 开发服务器的依赖缓存坏掉时界面会加载不出来（白屏），
rem 删掉它下次会自动重建，代价只有几秒。
if exist "node_modules\.vite" rmdir /s /q "node_modules\.vite" 2>nul

echo   正在启动，程序窗口马上会弹出来。
echo.
echo   注意：这个黑窗口要一直开着。
echo   关掉这个黑窗口，就等于关掉程序。
echo   要退出程序，直接关闭程序窗口就行。
echo.

call npm run dev

echo.
echo   程序已退出。
pause
exit /b 0

:nonode
echo   [错误] 没有找到 Node.js。
echo.
echo   请先安装：https://nodejs.org
echo   安装时保持默认选项，装完重新双击本文件。
echo.
pause
exit /b 1

:faildeps
echo.
echo   [错误] 依赖安装失败，请检查网络后重试。
echo.
pause
exit /b 1

:failbuild
echo.
echo   [错误] 编译失败，请把上面的信息发给管理员。
echo.
pause
exit /b 1
