@echo off
chcp 65001 >nul
setlocal
pushd "%~dp0" || exit /b 1
title DSH - Cloudflare
echo 正在准备资讯助手，首次启动可能需要几分钟...
where npm.cmd >nul 2>&1 || goto portable
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>=24 || (a===22 && b>=19) ? 0 : 1)" >nul 2>&1
if not errorlevel 1 goto install
:portable
set "arch=x64"
set "digest=97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc"
if /i "%PROCESSOR_ARCHITECTURE%"=="ARM64" (
  set "arch=arm64"
  set "digest=e182bd1026a6811c5ef22d8380dcc0bbb78006f752ee911f830f9b418e0da22f"
)
set "runtime=node-v24.24.0-win-%arch%"
set "cache=%LOCALAPPDATA%\NewsAssistant"
if exist "%cache%\%runtime%\npm.cmd" goto ready
echo 正在下载并验证便携版 Node.js...
powershell.exe -NoProfile -NonInteractive -Command "$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; $z=Join-Path $env:TEMP ([guid]::NewGuid().ToString()+'.zip'); try {Invoke-WebRequest -UseBasicParsing ('https://nodejs.org/dist/v24.24.0/'+$env:runtime+'.zip') -OutFile $z; if([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([IO.File]::ReadAllBytes($z))).Replace('-','') -ne $env:digest){throw 'Node.js SHA256 mismatch'}; Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Directory]::CreateDirectory($env:cache)|Out-Null; [IO.Compression.ZipFile]::ExtractToDirectory($z,$env:cache)} finally {if(Test-Path -LiteralPath $z){Remove-Item -LiteralPath $z}}"
if errorlevel 1 goto failed
:ready
set "PATH=%cache%\%runtime%;%PATH%"
:install
call npm ci --include=dev --no-audit --no-fund --loglevel=error
if errorlevel 1 goto failed
set "NODE_USE_ENV_PROXY=1"
if /i "%~1"=="--upgrade" (
  node setup.mjs --upgrade
) else (
  node setup.mjs
)
if errorlevel 1 goto stop
popd
exit /b 0
:failed
echo 准备失败，请检查网络，或安装 Node.js 24 LTS 后重试。
:stop
popd
pause
exit /b 1
