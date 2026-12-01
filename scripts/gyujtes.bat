@echo off
chcp 65001 >nul
rem ============================================================
rem FootballHu - migracio, build, deploy es webshop-gyujtes egy lepesben
rem Inditas: dupla kattintas (boltonkent 60 oldal), vagy: scripts\gyujtes.bat 2000
rem Masodik parameter: tovabbi kapcsolo a gyujtonek (pl. --frissites)
rem A teljes kimenet: adatok\naplo-gyujtes.txt, a CSV-k: adatok\<bolt>.csv
rem ============================================================
cd /d "%~dp0.."
set LIMIT=%1
if "%LIMIT%"=="" set LIMIT=60
set EXTRA=%2
if not exist adatok mkdir adatok
set LOG=adatok\naplo-gyujtes.txt
echo FootballHu gyujtes %date% %time% (limit: %LIMIT%) > %LOG%

echo [1/4] Adatbazis-migracio (tavoli)...
echo. >> %LOG%
echo ===== 1/4 migrations apply --remote ===== >> %LOG%
call npx wrangler d1 migrations apply footballhu-db --remote >> %LOG% 2>&1 || goto :hiba
call npx wrangler d1 migrations apply footballhu-db --local >> %LOG% 2>&1

echo [2/4] Build...
echo. >> %LOG%
echo ===== 2/4 npm run build ===== >> %LOG%
call npm run build >> %LOG% 2>&1 || goto :hiba

echo [3/4] Deploy...
echo. >> %LOG%
echo ===== 3/4 npx wrangler deploy ===== >> %LOG%
call npx wrangler deploy >> %LOG% 2>&1 || goto :hiba

echo [4/4] Webshop-gyujtes, boltonkent legfeljebb %LIMIT% oldal %EXTRA% (a boltok parhuzamosan, kb. %LIMIT% x 3 mp)...
echo       Az oldal mar frissult: a gyujtes alatt az adminban mehet az osszevonas es a jovahagyas.
echo       Ctrl+C-vel megszakithato, a kovetkezo futas onnan folytatja.
echo. >> %LOG%
echo ===== 4/4 node scripts\webshop-gyujto.mjs --limit %LIMIT% %EXTRA% ===== >> %LOG%
node scripts\webshop-gyujto.mjs --limit %LIMIT% %EXTRA% >> %LOG% 2>&1

echo.
echo KESZ. A CSV-k az adatok mappaban vannak. Szolj Claude-nak, a naplot o olvassa el.
pause
exit /b 0

:hiba
echo.
echo HIBA tortent - szolj Claude-nak, a naplobol (adatok\naplo-gyujtes.txt) latja, mi a gond.
pause
exit /b 1
