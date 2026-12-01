@echo off
chcp 65001 >nul
rem ============================================================
rem FootballHu - Cloudflare-bejelentkezes ujra
rem Akkor kell, ha a naploban ez all: "code: 7403" (lejart a bejelentkezes).
rem ============================================================
cd /d "%~dp0.."
echo [1/3] Kijelentkezes...
call npx wrangler logout
echo.
echo [2/3] Bejelentkezes: megnyilik a bongeszo, ott kattints az "Allow" gombra.
call npx wrangler login
echo.
echo [3/3] Ellenorzes...
call npx wrangler whoami
echo.
echo Ha fent latszik az e-mail-cimed, ujra indithatod: scripts\gyujtes-frissites.bat
pause
