@echo off
rem Teljes ujragyujtes: boltonkent az osszes termekoldalt ujratolti, a mar mentetteket is
rem (a kepcim es a leirasbol vett kategoria/talp miatt). A boltok parhuzamosan futnak, osszesen kb. 1 ora.
call "%~dp0gyujtes.bat" 2000 --frissites
