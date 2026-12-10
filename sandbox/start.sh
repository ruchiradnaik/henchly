#!/bin/sh
set -e
rm -f /tmp/.X99-lock
Xvfb :99 -screen 0 1280x800x24 -nolisten tcp &
sleep 1
# VNC listens on loopback inside the container only; noVNC (websockify) is the one way in.
x11vnc -display :99 -forever -shared -nopw -localhost -rfbport 5900 -quiet &
websockify --web /usr/share/novnc 6080 localhost:5900 &
exec node server.mjs
