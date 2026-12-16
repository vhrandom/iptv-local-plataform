FROM node:20-slim AS frontend-build
WORKDIR /build/frontend
COPY frontend/package.json ./
COPY frontend/src ./src
COPY frontend/public ./public
RUN npm run build

FROM python:3.12-slim
WORKDIR /srv
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    DB_PATH=/srv/data/iptv.db

RUN groupadd --system app \
    && useradd --system --gid app --home-dir /srv app \
    && mkdir -p /srv/data /srv/backend/data \
    && chown -R app:app /srv

COPY backend/requirements.txt ./backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt

COPY backend/app ./backend/app
COPY backend/data/sample.m3u ./backend/data/sample.m3u
COPY --from=frontend-build --chown=app:app /build/frontend/dist ./frontend/dist

USER app
VOLUME ["/srv/data"]
EXPOSE 8000
CMD ["uvicorn", "backend.app.main:app", "--host", "0.0.0.0", "--port", "8000"]
