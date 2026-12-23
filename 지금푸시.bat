@echo off
chcp 65001 >nul
cd /d "C:\Users\essoz\GitHub\guhaedo"

rem ============================================================
rem  지금푸시.bat — 수집기가 돌고 있는 중에도 안전하게 푸시
rem
rem  깃push.bat 은 "git add ." 라서 지금 쓰는 중인
rem  split_output/coords_apt_*.json 까지 올려버린다 (잘린 JSON 위험).
rem  이 파일은 안전한 것만 골라서 올린다.
rem  수집이 끝난 뒤에는 평소대로 깃push.bat 을 쓰면 된다.
rem ============================================================

echo === Aguagu : safe partial push ===
echo.

if exist ".git\index.lock" del /f /q ".git\index.lock"

set GIT=
rem --- 1) 일반 Git for Windows ---
if exist "C:\Program Files\Git\cmd\git.exe" set GIT=C:\Program Files\Git\cmd\git.exe
if exist "C:\Program Files (x86)\Git\cmd\git.exe" set GIT=C:\Program Files (x86)\Git\cmd\git.exe
if exist "%LOCALAPPDATA%\Programs\Git\cmd\git.exe" set GIT=%LOCALAPPDATA%\Programs\Git\cmd\git.exe
rem --- 2) PATH ---
if not defined GIT for /f "delims=" %%i in ('where git 2^>nul') do if not defined GIT set GIT=%%i
rem --- 3) GitHub Desktop 안에 들어있는 git (사장님 PC는 이것뿐이다) ---
if not defined GIT for /d %%d in ("%LOCALAPPDATA%\GitHubDesktop\app-*") do (
    if exist "%%d\resources\app\git\cmd\git.exe" set GIT=%%d\resources\app\git\cmd\git.exe
    if exist "%%d\resources\app\git\mingw64\bin\git.exe" set GIT=%%d\resources\app\git\mingw64\bin\git.exe
)
if not defined GIT if exist "%LOCALAPPDATA%\GitHubDesktop\resources\app\git\cmd\git.exe" set GIT=%LOCALAPPDATA%\GitHubDesktop\resources\app\git\cmd\git.exe
if not defined GIT if exist "%PROGRAMFILES%\GitHub Desktop\resources\app\git\cmd\git.exe" set GIT=%PROGRAMFILES%\GitHub Desktop\resources\app\git\cmd\git.exe

if not defined GIT (
    echo ERROR: Git not found. Use GitHub Desktop window instead, or install Git from https://git-scm.com
    pause
    exit /b
)

rem --- 인수인계서를 git 추적에서 뺀다 (비밀번호 포함, 공개 레포 금지) ---
rem     --cached 라서 내 컴퓨터의 파일은 그대로 남는다. git 목록에서만 빠진다.
"%GIT%" rm --cached --ignore-unmatch "아구구_인수인계서.md" >nul 2>&1
"%GIT%" rm --cached --ignore-unmatch "아구구_인수인계서.txt" >nul 2>&1
"%GIT%" rm --cached --ignore-unmatch "kapt_diag_result.txt" >nul 2>&1

echo [1] adding only the safe files ...
"%GIT%" add .gitignore
"%GIT%" add index.html
"%GIT%" add vercel.json
"%GIT%" add robots-partner.txt
"%GIT%" add partner
"%GIT%" add scripts/broker_auth.sql
"%GIT%" add scripts/metrics_functions.sql
"%GIT%" add scripts/build_metrics.sql
"%GIT%" add scripts/collect_kapt_tel.js
"%GIT%" add scripts/fill_kapt_meta.js
"%GIT%" add scripts/rebuild_all_apt.js
"%GIT%" add scripts/kapt_diag.js
"%GIT%" add split_output/kapt_tel.json
"%GIT%" add split_output/kapt_info.json
"%GIT%" add scripts/collect_kapt_fee.js
"%GIT%" add 깃push.bat
"%GIT%" add 푸시진단.bat
"%GIT%" add 지금푸시.bat
"%GIT%" add split_output/kapt_tel_override.json
"%GIT%" add 진단.bat
"%GIT%" add 핀박스채우기.bat

echo.
echo [2] what will be committed:
"%GIT%" status --short --untracked-files=no
echo.

echo [3] commit ...
"%GIT%" commit -m "feat: partner login/signup page, manager subdomain, a11y fixes (alt text, contrast, keyboard)"

echo [4] push ...
"%GIT%" push

echo.
echo ============================================================
echo  DONE.
echo  split_output/coords_apt_*.json were NOT pushed on purpose.
echo  The handover doc was removed from git tracking (file stays on disk).
echo  After the pin-box collector finishes, run the usual Git push .bat
echo ============================================================
pause
