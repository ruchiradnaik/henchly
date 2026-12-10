FROM mcr.microsoft.com/playwright:v1.65.2-noble
RUN apt-get update && apt-get install -y --no-install-recommends xvfb x11vnc novnc websockify \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
RUN npm init -y >/dev/null && npm install playwright@1.65.2
COPY server.mjs start.sh ./
RUN chmod +x start.sh && mkdir -p /profile /workspace && chown -R pwuser /profile /workspace /app
USER pwuser
ENV DISPLAY=:99
EXPOSE 7070 6080
CMD ["./start.sh"]
