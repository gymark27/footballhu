@echo off
chcp 65001 >nul
rem FootballHu - build es deploy (naplo: adatok\naplo-deploy.txt)
cd /d "%~dp0.."
if not exist adatok mkdir adatok
echo [1/3] Adatbazis-migracio (tavoli)...
call npx wrangler d1 migrations apply footballhu-db --remote > adatok\naplo-deploy.txt 2>&1 || goto :hiba
echo [2/3] Build...
call npm run build >> adatok\naplo-deploy.txt 2>&1 || goto :hiba
echo [3/3] Deploy...
call npx wrangler deploy >> adatok\naplo-deploy.txt 2>&1 || goto :hiba
echo KESZ.
pause
exit /b 0
:hiba
echo HIBA - szolj Claude-nak (adatok\naplo-deploy.txt).
pause
exit /b 1
