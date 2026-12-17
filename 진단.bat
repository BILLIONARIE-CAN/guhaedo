@echo off
cd /d "C:\Users\essoz\GitHub\guhaedo"

echo === K-apt API diagnosis (5 calls, about 10 seconds) ===
echo.
set NODE=
if exist "C:\Program Files\nodejs\node.exe" set NODE=C:\Program Files\nodejs\node.exe
for /f "delims=" %%i in ('where node 2^>nul') do if not defined NODE set NODE=%%i
if not defined NODE ( echo ERROR: Node.js not found. & pause & exit /b )

"%NODE%" scripts\kapt_diag.js > kapt_diag_result.txt 2>&1
type kapt_diag_result.txt
echo.
echo ============================================
echo  Result also saved to kapt_diag_result.txt
echo ============================================
pause
