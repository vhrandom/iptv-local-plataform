import re
from pathlib import Path

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse, JSONResponse

from ..core.config import settings

router = APIRouter(prefix="/api/v1/app", tags=["app"])


def _gradle_version() -> tuple[str, int]:
    """Lee versionName y versionCode de build.gradle para no duplicar la versión."""
    version_name = "0"
    version_code = 0
    path = Path(settings.APK_BUILD_GRADLE)
    try:
        text = path.read_text(encoding="utf-8")
    except OSError:
        return version_name, version_code
    match = re.search(r'versionName\s+["\']([^"\']+)["\']', text)
    if match:
        version_name = match.group(1)
    match = re.search(r"versionCode\s+(\d+)", text)
    if match:
        version_code = int(match.group(1))
    return version_name, version_code


def _apk_info() -> dict:
    path = Path(settings.APK_PATH)
    exists = path.is_file()
    version_name, version_code = _gradle_version()
    if settings.APK_VERSION:
        version_name = settings.APK_VERSION
    if settings.APK_VERSION_CODE.isdigit():
        version_code = int(settings.APK_VERSION_CODE)
    return {
        "available": exists,
        "version": version_name,
        "version_code": version_code,
        "size": path.stat().st_size if exists else 0,
        "filename": "iptv-local.apk",
    }


@router.get("/version")
def app_version():
    # Sin caché: cada build nuevo debe detectarse al instante.
    return JSONResponse(_apk_info(), headers={"Cache-Control": "no-store"})


@router.get("/apk")
def download_apk():
    path = Path(settings.APK_PATH)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="El APK todavía no está disponible en el servidor.")
    return FileResponse(
        path,
        media_type="application/vnd.android.package-archive",
        filename="iptv-local.apk",
        headers={"Cache-Control": "no-store"},
    )
