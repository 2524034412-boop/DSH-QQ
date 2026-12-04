@echo off
rem Auto-start the ESP32/SHT30 serial collector (window is hidden by the launcher).
rem Output is redirected: Write-Host throws when there is no console.
powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "D:\DSH\qq-bridge\scripts\serial-env.ps1" >> "D:\DSH\qq-bridge\state\serial-env.out" 2>&1
