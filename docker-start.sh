#!/usr/bin/env bash
cd "$(dirname "$0")"

echo ""
echo " ========================================"
echo "   NexTalk Messenger — Docker Launcher"
echo " ========================================"
echo ""

if ! command -v docker &> /dev/null; then
    echo " [ERROR] Docker CLI не найден!"
    exit 1
fi

docker compose up -d --build
echo ""
echo " NexTalk Messenger запущен: http://localhost:8000"
docker compose logs -f messenger
