@echo off
chcp 65001 >nul
rem FootballHu - az osszes teszt futtatasa a HELYI adatbazison (naplo: adatok\naplo-tesztek.txt)
rem Elinditja a helyi szervert egy kulon ablakban, lefuttatja a teszteket, majd leallitja.
cd /d "%~dp0.."
if not exist adatok mkdir adatok
echo FootballHu tesztek - %date% %time% > adatok\naplo-tesztek.txt

echo [1/6] Helyi adatbazis-migracio...
call npx wrangler d1 migrations apply footballhu-db --local >> adatok\naplo-tesztek.txt 2>&1 || goto :hiba

echo [2/6] Egysegtesztek...
call node --test "tests/*.test.mjs" >> adatok\naplo-tesztek.txt 2>&1

echo [3/6] Helyi szerver inditasa (kulon ablakban)...
start "FootballHu helyi szerver" cmd /c "npx wrangler dev --test-scheduled --local-upstream 127.0.0.1:8787 --var API_CACHE_SEC:0"
set /a tries=0
:var
timeout /t 2 /nobreak >nul
set /a tries+=1
curl -s http://127.0.0.1:8787/api/health >nul 2>&1 && goto :fut
if %tries% lss 45 goto :var
echo A helyi szerver nem indult el.
goto :hiba
:fut

echo [4/6] API-integracios tesztek...
call node tests/api-integracios.mjs >> adatok\naplo-tesztek.txt 2>&1
echo [5/6] Biztonsagi tesztek (SQL-befecskendezes, bemenetek, jogosultsag)...
call node tests/biztonsagi-tesztek.mjs >> adatok\naplo-tesztek.txt 2>&1
echo [6/6] Importalo-tesztek...
call node tests/import-integracios.mjs >> adatok\naplo-tesztek.txt 2>&1

taskkill /fi "WINDOWTITLE eq FootballHu helyi szerver*" /t /f >nul 2>&1
echo.
echo Osszesites:
findstr /c:"Sikeres:" /c:"# pass" /c:"# fail" adatok\naplo-tesztek.txt
echo.
echo KESZ. A reszletek: adatok\naplo-tesztek.txt, tests\eredmenyek.json, tests\biztonsagi-eredmenyek.json
pause
exit /b 0
:hiba
taskkill /fi "WINDOWTITLE eq FootballHu helyi szerver*" /t /f >nul 2>&1
echo HIBA - szolj Claude-nak (adatok\naplo-tesztek.txt).
pause
exit /b 1
