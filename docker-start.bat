@echo off
setlocal enabledelayedexpansion
title NexTalk Messenger — Docker Launcher
cd /d "%~dp0"

echo.
echo  ========================================
echo    NexTalk Messenger — Docker Launcher
echo  ========================================
echo.

where docker >nul 2>&1
if %errorlevel% neq 0 (
    echo  [ERROR] Docker CLI не найден в PATH!
    echo  Пожалуйста, установите Docker Desktop: https://www.docker.com/products/docker-desktop
    pause
    exit /b 1
)

docker info >nul 2>&1
if %errorlevel% neq 0 (
    echo  [ERROR] Docker демон не запущен!
    echo  Запустите Docker Desktop и попробуйте снова.
    pause
    exit /b 1
)

echo  Запуск контейнера фронтенда...
docker compose up -d --build

if %errorlevel% neq 0 (
    echo  [ERROR] Ошибка при запуске Docker Compose!
    pause
    exit /b %errorlevel%
)

echo.
echo  ========================================
echo   NexTalk Messenger запущен в Docker!
echo   Веб-интерфейс: http://localhost:8000
echo  ========================================
echo.
start http://localhost:8000
docker compose logs -f messenger
