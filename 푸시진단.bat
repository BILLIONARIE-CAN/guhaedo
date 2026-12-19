@echo off
chcp 65001 >nul
cd /d "C:\Users\essoz\GitHub\guhaedo"
set LOG=push_log.txt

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

echo ===== push diagnosis ===== > "%LOG%"
echo GIT=%GIT% >> "%LOG%"
if not defined GIT ( echo ERROR: git not found anywhere (no Git for Windows, no GitHub Desktop bundle) >> "%LOG%" & type "%LOG%" & pause & exit /b )

echo. >> "%LOG%"
echo --- version --- >> "%LOG%"
"%GIT%" --version >> "%LOG%" 2>&1

echo. >> "%LOG%"
echo --- remote --- >> "%LOG%"
"%GIT%" remote -v >> "%LOG%" 2>&1

echo. >> "%LOG%"
echo --- branch/head --- >> "%LOG%"
"%GIT%" rev-parse --abbrev-ref HEAD >> "%LOG%" 2>&1

echo. >> "%LOG%"
echo --- changed file count --- >> "%LOG%"
"%GIT%" status --porcelain --untracked-files=no > tmp_status.txt 2>>"%LOG%"
for /f %%c in ('find /c /v "" ^< tmp_status.txt') do echo modified=%%c >> "%LOG%"
del /f /q tmp_status.txt

echo. >> "%LOG%"
echo --- push dry run --- >> "%LOG%"
"%GIT%" push --dry-run >> "%LOG%" 2>&1

echo. >> "%LOG%"
echo --- fsck quick --- >> "%LOG%"
"%GIT%" count-objects -vH >> "%LOG%" 2>&1

type "%LOG%"
echo.
echo ============================================
echo  Saved to push_log.txt
echo ============================================
pause
