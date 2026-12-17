import os
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[3]  # iptv-local-platform/
# Carga .env de la raíz si existe; las variables reales del entorno tienen prioridad.
load_dotenv(ROOT / ".env", override=False)
DATA_DIR = ROOT / "backend" / "data"
DEFAULT_M3U_FILES = [
    DATA_DIR / "canales_activos.m3u",
    DATA_DIR / "peliculas_activas.m3u",
]
DEFAULT_M3U_FILES = [path for path in DEFAULT_M3U_FILES if path.is_file()]
if not DEFAULT_M3U_FILES:
    DEFAULT_M3U_FILES = [DATA_DIR / "sample.m3u"]
DEFAULT_M3U = ";".join(str(path) for path in DEFAULT_M3U_FILES)

class Settings:
    # M3U_SOURCE admite varias rutas/URLs separadas por punto y coma.
    M3U_SOURCE = os.getenv("M3U_SOURCE", DEFAULT_M3U)
    # URL o ruta a XMLTV (.xml o .xml.gz). Opcional.
    EPG_SOURCE = os.getenv("EPG_SOURCE", "")
    DB_PATH = os.getenv("DB_PATH", str(ROOT / "backend" / "data" / "iptv.db"))
    CACHE_TTL = int(os.getenv("CACHE_TTL", "1800"))  # segundos
    USER_AGENT = os.getenv("USER_AGENT", "Mozilla/5.0 (X11; Linux x86_64) IPTVLocal/1.0")
    # Integración opcional con TMDB para las fichas de películas.
    TMDB_API_KEY = os.getenv("TMDB_API_KEY", "").strip()
    TMDB_LANG = os.getenv("TMDB_LANG", "es-ES").strip() or "es-ES"
    TMDB_CACHE_TTL = int(os.getenv("TMDB_CACHE_TTL", "2592000"))  # 30 días
    TMDB_TIMEOUT = float(os.getenv("TMDB_TIMEOUT", "10"))
    # APK para actualizar la app Android desde el propio reproductor.
    APK_PATH = os.getenv(
        "APK_PATH",
        str(ROOT / "android-wrapper" / "android" / "app" / "build" / "outputs" / "apk" / "debug" / "app-debug.apk"),
    )
    APK_BUILD_GRADLE = os.getenv(
        "APK_BUILD_GRADLE",
        str(ROOT / "android-wrapper" / "android" / "app" / "build.gradle"),
    )
    # Opcionales para sobrescribir la versión publicada sin tocar build.gradle.
    APK_VERSION = os.getenv("APK_VERSION", "").strip()
    APK_VERSION_CODE = os.getenv("APK_VERSION_CODE", "").strip()
    # Orígenes permitidos por CORS, separados por coma. El frontend servido por
    # FastAPI es same-origin; solo la app Capacitor necesita estos orígenes.
    CORS_ORIGINS = [
        origin.strip()
        for origin in os.getenv(
            "CORS_ORIGINS",
            "http://localhost,https://localhost,capacitor://localhost",
        ).split(",")
        if origin.strip()
    ]

settings = Settings()
