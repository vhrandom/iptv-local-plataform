from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from .api import channels, metadata, people, proxy, updater
from .core.config import ROOT, settings
from .core.db import init_db

@asynccontextmanager
async def lifespan(_):
    init_db()
    yield

app = FastAPI(title="IPTV Local", lifespan=lifespan)
app.add_middleware(GZipMiddleware, minimum_size=1024)
app.add_middleware(CORSMiddleware, allow_origins=settings.CORS_ORIGINS, allow_methods=["*"], allow_headers=["*"])

@app.middleware("http")
async def cache_headers(request, call_next):
    response = await call_next(request)
    path = request.url.path
    if path.startswith("/api/"):
        response.headers.setdefault("Cache-Control", "no-store")
    elif path.startswith("/stream/"):
        response.headers.setdefault("Cache-Control", "no-store")
    elif path == "/sw.js":
        response.headers.setdefault("Cache-Control", "no-cache")
    elif "v=" in request.url.query and path != "/":
        # Los recursos del shell llevan ?v=N: pueden cachearse indefinidamente.
        response.headers.setdefault("Cache-Control", "public, max-age=31536000, immutable")
    return response
app.include_router(channels.router)
app.include_router(metadata.router)
app.include_router(people.router)
app.include_router(proxy.router)
app.include_router(updater.router)

# Sirve el frontend: dist/ (compilado) si existe, si no src/ + public/
fe = ROOT / "frontend"
web = fe / "dist" if (fe / "dist").exists() else fe / "src"
pub = fe / "public"
if pub.exists() and web.name == "src":  # modo desarrollo: sin build, sirve public/ también
    @app.get("/sw.js", include_in_schema=False)
    def sw(): return FileResponse(pub / "sw.js", media_type="text/javascript")
    @app.get("/manifest.webmanifest", include_in_schema=False)
    def manifest(): return FileResponse(pub / "manifest.webmanifest")
    app.mount("/assets", StaticFiles(directory=pub / "assets"), name="assets")

if web.exists():
    app.mount("/", StaticFiles(directory=web, html=True), name="web")
