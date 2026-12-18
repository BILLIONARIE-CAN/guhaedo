@echo off
rem 한글이 깨지지 않도록 콘솔을 UTF-8 로 (Node 출력이 UTF-8 이라서)
chcp 65001 >nul
cd /d "C:\Users\essoz\GitHub\guhaedo"

echo === Aguagu : fill empty pin-box fields (heat / sale type / built / road address) ===
echo.
echo This talks to data.go.kr from THIS PC (Korean IP). It takes 30-40 minutes.
echo You can close the window any time - run it again and it resumes.
echo.

set NODE=
if exist "C:\Program Files\nodejs\node.exe" set NODE=C:\Program Files\nodejs\node.exe
if exist "C:\Program Files (x86)\nodejs\node.exe" set NODE=C:\Program Files (x86)\nodejs\node.exe
for /f "delims=" %%i in ('where node 2^>nul') do if not defined NODE set NODE=%%i

if not defined NODE (
    echo ERROR: Node.js not found. Install from https://nodejs.org
    pause
    exit /b
)

echo [1/2] Collecting from K-apt ...
"%NODE%" scripts\fill_kapt_meta.js
if errorlevel 1 (
    echo.
    echo Collector stopped with an error. Nothing was lost - run this file again.
    pause
    exit /b
)

echo.
echo [2/2] Syncing coords_all_apt.json ...
"%NODE%" scripts\rebuild_all_apt.js

echo.
echo ============================================
echo  DONE. Now push split_output\ with GitHub Desktop.
echo  (or just double-click Git push .bat)
echo ============================================
pause
