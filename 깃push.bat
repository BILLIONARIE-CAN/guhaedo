@echo off
cd /d "C:\Users\essoz\GitHub\guhaedo"

echo === Aguagu Git Push ===
echo.

if exist ".git\index.lock" del /f /q ".git\index.lock"

set GIT=
rem --- 1) Git for Windows ---
if exist "C:\Program Files\Git\cmd\git.exe" set GIT=C:\Program Files\Git\cmd\git.exe
if exist "C:\Program Files (x86)\Git\cmd\git.exe" set GIT=C:\Program Files (x86)\Git\cmd\git.exe
if exist "%LOCALAPPDATA%\Programs\Git\cmd\git.exe" set GIT=%LOCALAPPDATA%\Programs\Git\cmd\git.exe
rem --- 2) PATH ---
if not defined GIT for /f "delims=" %%i in ('where git 2^>nul') do if not defined GIT set GIT=%%i
rem --- 3) git bundled inside GitHub Desktop (this PC has only this) ---
if not defined GIT for /d %%d in ("%LOCALAPPDATA%\GitHubDesktop\app-*") do (
    if exist "%%d\resources\app\git\cmd\git.exe" set GIT=%%d\resources\app\git\cmd\git.exe
    if exist "%%d\resources\app\git\mingw64\bin\git.exe" set GIT=%%d\resources\app\git\mingw64\bin\git.exe
)
if not defined GIT if exist "%LOCALAPPDATA%\GitHubDesktop\resources\app\git\cmd\git.exe" set GIT=%LOCALAPPDATA%\GitHubDesktop\resources\app\git\cmd\git.exe
if not defined GIT if exist "%PROGRAMFILES%\GitHub Desktop\resources\app\git\cmd\git.exe" set GIT=%PROGRAMFILES%\GitHub Desktop\resources\app\git\cmd\git.exe
if not defined GIT (
    echo ERROR: Git not found. Please install Git from https://git-scm.com
    pause
    exit
)

echo Git found: %GIT%
echo.

echo [1] git add...
"%GIT%" add .

echo [2] git commit...
"%GIT%" commit -m "517 missing apts added + parking/entrance/builder data + handover doc"

echo [3] git push...
"%GIT%" push

echo.
echo === Done! ===
pause
