@echo off
chcp 65001 >nul
rem ============================================================
rem FootballHu - build, deploy es a webshopok felmerese egy lepesben
rem Inditas: dupla kattintas, vagy a projekt mappajaban: scripts\elokeszites.bat
rem A teljes kimenet: adatok\naplo.txt (ebbol dolgozik tovabb Claude)
rem ============================================================
cd /d "%~dp0.."
if not exist adatok mkdir adatok
set LOG=adatok\naplo.txt
echo FootballHu elokeszites %date% %time% > %LOG%

echo [1/3] Build... (kb. fel perc)
echo. >> %LOG%
echo ===== 1/3 npm run build ===== >> %LOG%
call npm run build >> %LOG% 2>&1 || goto :hiba

echo [2/3] Deploy a Cloudflare-re...
echo. >> %LOG%
echo ===== 2/3 npx wrangler deploy ===== >> %LOG%
call npx wrangler deploy >> %LOG% 2>&1 || goto :hiba

echo [3/3] Webshopok felmerese (robots.txt, oldalterkep, 3 probaoldal boltonkent; 2-5 perc)...
echo. >> %LOG%
echo ===== 3/3 node scripts\webshop-gyujto.mjs --felderites ===== >> %LOG%
node scripts\webshop-gyujto.mjs --felderites >> %LOG% 2>&1

echo.
echo KESZ. Szolj Claude-nak, a naplot (adatok\naplo.txt) o maga olvassa el.
pause
exit /b 0

:hiba
echo.
echo HIBA tortent - szolj Claude-nak, a naplobol (adatok\naplo.txt) latja, mi a gond.
pause
exit /b 1
