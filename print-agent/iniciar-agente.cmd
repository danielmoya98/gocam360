@echo off
rem gocam360 - inicia el agente de impresion (doble clic)
cd /d "%~dp0"
if not exist node_modules (
  echo Instalando dependencias...
  call npm install --omit=dev
)
if not exist .env (
  echo Falta el archivo .env. Copia .env.example como .env y completalo.
  pause
  exit /b 1
)
node agent.mjs
pause
