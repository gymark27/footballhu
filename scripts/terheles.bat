@echo off
chcp 65001 >nul
rem FootballHu - terheleses teszt a HELYI szerveren (naplo: adatok\naplo-terheles.txt)
rem 1) mesterseges adat (680 modell, 4700 tetel) 2) helyi szerver 3) meres 4) az adat torlese
cd /d "%~dp0.."
if not exist adatok mkdir adatok
echo FootballHu terheleses teszt - %date% %time% > adatok\naplo-terheles.txt
echo [1/4] Mesterseges adat a helyi adatbazisba (kb. 1 perc)...
call npx wrangler d1 migrations apply footballhu-db --local >> adatok\naplo-terheles.txt 2>&1
call node tests/terheles-adat.mjs >> adatok\naplo-terheles.txt 2>&1 || goto :hiba
echo [2/4] Helyi szerver inditasa (kulon ablakban)...
start "FootballHu terheles szerver" cmd /c "npx wrangler dev --local-upstream 127.0.0.1:8787 --var FINDER_MODE:rule"
set /a tries=0
:var
timeout /t 2 /nobreak >nul
set /a tries+=1
curl -s http://127.0.0.1:8787/api/health >nul 2>&1 && goto :fut
if %tries% lss 45 goto :var
goto :hiba
:fut
echo [3/4] Meres: 1, 5, 10, 25, 50, 100 parhuzamos felhasznalo, lepcsonkent 30 mp (kb. 3,5 perc)...
call node tests/terheles.mjs >> adatok\naplo-terheles.txt 2>&1
findstr /c:"felhasznalo" /c:"felhaszn" adatok\naplo-terheles.txt
taskkill /fi "WINDOWTITLE eq FootballHu terheles szerver*" /t /f >nul 2>&1
echo [4/4] A mesterseges adat torlese...
call node tests/terheles-adat.mjs --torles >> adatok\naplo-terheles.txt 2>&1
echo KESZ. Eredmeny: tests\terheles-eredmenyek.json
pause
exit /b 0
:hiba
taskkill /fi "WINDOWTITLE eq FootballHu terheles szerver*" /t /f >nul 2>&1
echo HIBA - szolj Claude-nak (adatok\naplo-terheles.txt).
pause
exit /b 1
