import asyncio
import ipaddress
import logging
import socket
from urllib.parse import urljoin, urlparse

import httpx
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response, StreamingResponse
from ..core.config import settings
from ..services.hls import rewrite_playlist

router = APIRouter(tags=["proxy"])
PASS = ("content-type", "content-range", "accept-ranges", "content-length")
logger = logging.getLogger("iptv.proxy")
MAX_REDIRECTS = 5


async def _validate_url(url: str) -> None:
    """Rechaza esquemas, hosts locales y direcciones internas no permitidas."""
    try:
        parsed = urlparse(url)
        host = parsed.hostname
        port = parsed.port
    except ValueError:
        raise HTTPException(400, "URL inválida") from None
    if parsed.scheme not in ("http", "https") or not host:
        raise HTTPException(400, "Solo se permiten URLs http/https")
    if host.lower() in {"localhost", "metadata.google.internal"} or host.lower().endswith(".localhost"):
        raise HTTPException(400, "Host no permitido")
    try:
        infos = await asyncio.to_thread(
            socket.getaddrinfo,
            host,
            port or (443 if parsed.scheme == "https" else 80),
            type=socket.SOCK_STREAM,
        )
    except socket.gaierror:
        raise HTTPException(502, f"No se pudo resolver el host de origen: {host}") from None
    for info in infos:
        try:
            ip = ipaddress.ip_address(info[4][0])
        except ValueError:
            continue
        if ip.is_loopback or ip.is_link_local or ip.is_unspecified or ip.is_multicast or ip.is_reserved:
            raise HTTPException(400, "El origen apunta a una dirección no permitida")


async def _send(client: httpx.AsyncClient, method: str, url: str, headers: dict[str, str]) -> httpx.Response:
    """Envía la petición siguiendo redirecciones validadas una por una."""
    for _ in range(MAX_REDIRECTS + 1):
        await _validate_url(url)
        response = await client.send(client.build_request(method, url, headers=headers), stream=True)
        location = response.headers.get("location")
        if response.status_code in (301, 302, 303, 307, 308) and location:
            await response.aclose()
            url = urljoin(str(response.url), location)
            if response.status_code == 303:
                method = "GET"
            continue
        return response
    raise HTTPException(502, "Demasiadas redirecciones en el origen")


def _error_detail(error: Exception, url: str) -> str:
    host = urlparse(url).hostname or "origen"
    return f"No se pudo conectar al origen ({host}): {type(error).__name__}"


@router.head("/stream/proxy")
async def proxy_head(url: str):
    await _validate_url(url)
    async with httpx.AsyncClient(follow_redirects=False, timeout=httpx.Timeout(15, read=30)) as client:
        try:
            r = await _send(client, "HEAD", url, {"User-Agent": settings.USER_AGENT})
            await r.aclose()
        except httpx.HTTPError as e:
            logger.warning("HEAD falló para %s: %s", urlparse(url).hostname, type(e).__name__)
            raise HTTPException(502, _error_detail(e, url)) from None
    return Response(
        status_code=r.status_code,
        headers={k: v for k, v in r.headers.items() if k.lower() in PASS},
    )


@router.get("/stream/proxy")
async def proxy(request: Request, url: str):
    await _validate_url(url)
    headers = {"User-Agent": settings.USER_AGENT}
    if "range" in request.headers:
        headers["Range"] = request.headers["range"]
    client = httpx.AsyncClient(follow_redirects=False, timeout=httpx.Timeout(15, read=30))
    try:
        r = await _send(client, "GET", url, headers)
    except httpx.HTTPError as e:
        await client.aclose()
        logger.warning("GET falló para %s: %s", urlparse(url).hostname, type(e).__name__)
        raise HTTPException(502, _error_detail(e, url)) from None
    except HTTPException:
        await client.aclose()
        raise

    ctype = r.headers.get("content-type", "")
    if ".m3u8" in urlparse(str(r.url)).path.lower() or "mpegurl" in ctype.lower():
        body = (await r.aread()).decode("utf-8", "ignore")
        await r.aclose(); await client.aclose()
        if body.lstrip().startswith("#EXTM3U"):
            return Response(rewrite_playlist(body, str(r.url)),
                            media_type="application/vnd.apple.mpegurl",
                            headers={"Cache-Control": "no-cache"})
        return Response(body, status_code=r.status_code, media_type=ctype or None)

    async def gen():
        try:
            async for chunk in r.aiter_bytes():
                yield chunk
        except httpx.TransportError as error:
            logger.warning("El origen %s interrumpió el stream: %s", urlparse(url).hostname, type(error).__name__)
        finally:
            await r.aclose(); await client.aclose()

    return StreamingResponse(gen(), status_code=r.status_code,
                             headers={k: v for k, v in r.headers.items() if k.lower() in PASS})
