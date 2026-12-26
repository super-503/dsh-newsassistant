@echo off
chcp 65001 >nul
call "%~dp0一键部署.cmd" --upgrade
exit /b %errorlevel%
