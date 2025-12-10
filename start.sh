#!/usr/bin/env bash
# Simple launcher: serves the app and opens it in the default browser.
cd "$(dirname "$0")" || exit 1
PORT=8000
python3 -m http.server "$PORT" >/dev/null 2>&1 &
SERVER_PID=$!
sleep 1
open "http://localhost:${PORT}/"
echo "Clapperboard app running at http://localhost:${PORT}/"
echo "Press Ctrl+C to stop the server (PID $SERVER_PID)."
wait $SERVER_PID
