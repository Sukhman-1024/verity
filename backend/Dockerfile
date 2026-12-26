FROM python:3.12-slim

WORKDIR /app

# Install patched static FFmpeg (>=8.0.2 / >=7.1.4 for CVE-2026-107698) and runtime tools
ARG FFMPEG_STATIC_URL=https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-amd64-static.tar.xz
RUN apt-get update && apt-get install -y --no-install-recommends \
    curl \
    unzip \
    xz-utils \
    ca-certificates \
  && curl -fsSL "${FFMPEG_STATIC_URL}" -o /tmp/ffmpeg.tar.xz \
  && mkdir -p /tmp/ffmpeg-extract \
  && tar -xJf /tmp/ffmpeg.tar.xz -C /tmp/ffmpeg-extract --strip-components=1 \
  && cp /tmp/ffmpeg-extract/ffmpeg /tmp/ffmpeg-extract/ffprobe /usr/local/bin/ \
  && chmod +x /usr/local/bin/ffmpeg /usr/local/bin/ffprobe \
  && rm -rf /tmp/ffmpeg.tar.xz /tmp/ffmpeg-extract \
  && python3 -c "import re, subprocess, sys; out = subprocess.check_output(['ffmpeg', '-version'], text=True); m = re.search(r'ffmpeg version n?(\d+)\.(\d+)(?:\.(\d+))?', out); assert m, f'Unparseable ffmpeg version: {out[:120]}'; maj, minv, pat = int(m.group(1)), int(m.group(2)), int(m.group(3) or 0); ok = (maj > 8) or (maj == 8 and (minv > 0 or pat >= 2)) or (maj == 7 and (minv > 1 or pat >= 4)); print(f'FFmpeg verified: {maj}.{minv}.{pat} ok={ok}'); sys.exit(0 if ok else 1)" \
  && curl -fsSL https://deno.land/install.sh | DENO_INSTALL=/usr/local sh \
  && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

EXPOSE 8000

# API container default (run dedicated worker container separately):
#   procrastinate --app=backend.worker.procrastinate_app worker
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
