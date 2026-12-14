#!/bin/sh
# Back só na rede interna do container; o front é a única porta aberta.
set -e
cd /app/backend
python -m src.web --host 127.0.0.1 --port 8000 &
cd /app/frontend
exec node node_modules/vite/bin/vite.js preview --host 0.0.0.0 --port 8080 --strictPort
