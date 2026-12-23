@echo off
chcp 65001 >nul
cd /d "C:\Users\essoz\GitHub\guhaedo"

rem  클라우드푸시.bat - Cloudflare 이사용 파일 4개만 골라서 올린다
rem  partner(중개사 가입)는 가입자 정보 보호를 마친 뒤에 올린다

echo === Aguagu : Cloudflare files push ===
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

echo [1] adding Cloudflare files only ...
"%GIT%" add .gitignore
"%GIT%" add wrangler.jsonc
"%GIT%" add index.html
"%GIT%" add cf/build.mjs cf/data.mjs cf/worker.mjs

echo.
echo [2] what will be committed:
"%GIT%" status --short --untracked-files=no
echo.

echo [3] commit ...
"%GIT%" commit -m "fix: broken home page (misplaced keyboard script), build-time html check" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -m "Claude-Session: https://claude.ai/code/session_01QAMHCnDdztxtagfZwJBue9"

echo [4] push ...
"%GIT%" push

echo.
echo === DONE. If you see "main -> main" above, it worked. ===
pause
