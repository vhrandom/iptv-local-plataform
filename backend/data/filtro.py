from concurrent.futures import ThreadPoolExecutor, as_completed
import argparse
from datetime import datetime
from functools import lru_cache
import ipaddress
from pathlib import Path
import shutil
import socket
import time
from urllib.parse import urljoin, urlsplit
import requests

MAX_PLAYLIST_BYTES = 1024 * 1024
MAX_PLAYLIST_DEPTH = 3
MAX_REDIRECCIONES = 5
MOTIVOS_TRANSITORIOS = {"timeout", "conexion", "error-red", "http-429"}


class _FalloVerificacion(Exception):
  def __init__(self, motivo):
    super().__init__(motivo)
    self.motivo = motivo


def cargar_contenido_m3u(ruta_archivo):
  """Lee el texto de un archivo M3U local."""
  with open(ruta_archivo, "r", encoding="utf-8", errors="ignore") as f:
    return f.read()


def parsear_m3u(contenido):
  """
    Extrae pares de (metadatos_extinf, url_stream) del contenido M3U.
    """
  lineas = [linea.strip() for linea in contenido.splitlines() if linea.strip()]
  canales = []
  bloque_actual = []

  for linea in lineas:
    if linea.startswith("#EXTM3U"):
      continue
    elif linea.startswith("#"):
      bloque_actual.append(linea)
    else:
      if bloque_actual:
        canales.append(("\n".join(bloque_actual), linea))
        bloque_actual = []
      else:
        canales.append(("#EXTINF:-1,Canal sin nombre", linea))

  return canales


def _leer_playlist(resp, primera_parte):
  partes = [primera_parte]
  total = len(primera_parte)

  for parte in resp.iter_content(chunk_size=64 * 1024):
    if not parte:
      continue
    total += len(parte)
    if total > MAX_PLAYLIST_BYTES:
      return None
    partes.append(parte)

  return b"".join(partes).decode("utf-8-sig", errors="ignore")


def _es_html(content_type, contenido):
  inicio = contenido.lstrip().lower()
  return "text/html" in content_type or inicio.startswith(
      (b"<!doctype html", b"<html")
  )


def _primera_entrada_hls(playlist):
  variante_pendiente = False
  segmento_pendiente = False
  primera_uri = None

  for linea in playlist.splitlines():
    linea = linea.strip()
    if not linea:
      continue
    if linea.startswith("#EXT-X-STREAM-INF"):
      variante_pendiente = True
    elif linea.startswith("#EXTINF"):
      segmento_pendiente = True
    elif not linea.startswith("#"):
      if variante_pendiente:
        return linea, True
      if segmento_pendiente:
        return linea, False
      if primera_uri is None:
        primera_uri = linea

  return (primera_uri, False) if primera_uri else (None, False)


def _motivo_error_red(error):
  if isinstance(error, requests.Timeout):
    return "timeout"
  if isinstance(error, requests.ConnectionError):
    return "conexion"
  return "error-red"


@lru_cache(maxsize=1024)
def _host_permitido(host, puerto):
  try:
    direcciones = socket.getaddrinfo(
        host, puerto, type=socket.SOCK_STREAM
    )
  except OSError:
    # Si falla el DNS, requests fallará después como error de conexión.
    return True
  for direccion in direcciones:
    ip_texto = direccion[4][0].split("%", 1)[0]
    try:
      ip = ipaddress.ip_address(ip_texto)
    except ValueError:
      continue
    if ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_unspecified:
      return False
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
      ipv4 = ip.ipv4_mapped
      if (
          ipv4.is_loopback or ipv4.is_link_local or ipv4.is_multicast
          or ipv4.is_unspecified
      ):
        return False
  return True


def _validar_url_stream(url):
  partes = urlsplit(url)
  if partes.scheme.lower() not in {"http", "https"} or not partes.hostname:
    raise _FalloVerificacion("url-invalida")
  try:
    puerto = partes.port or (443 if partes.scheme.lower() == "https" else 80)
  except ValueError as error:
    raise _FalloVerificacion("url-invalida") from error
  if not _host_permitido(partes.hostname.lower(), puerto):
    raise _FalloVerificacion("url-bloqueada")


def _abrir_url(url, headers, timeout):
  actual = url
  for _ in range(MAX_REDIRECCIONES + 1):
    _validar_url_stream(actual)
    try:
      resp = requests.get(
          actual, headers=headers, timeout=timeout, stream=True,
          allow_redirects=False
      )
    except requests.RequestException as error:
      raise _FalloVerificacion(_motivo_error_red(error)) from error
    if resp.status_code in {301, 302, 303, 307, 308}:
      destino = resp.headers.get("location")
      resp.close()
      if not destino:
        raise _FalloVerificacion(f"http-{resp.status_code}")
      actual = urljoin(actual, destino)
      continue
    if not 200 <= resp.status_code < 300:
      codigo = resp.status_code
      resp.close()
      raise _FalloVerificacion(f"http-{codigo}")
    return resp
  raise _FalloVerificacion("demasiadas-redirecciones")


def _verificar_hls(url, headers, timeout, profundidad=0, permitir_directo=False):
  with _abrir_url(url, headers, timeout) as resp:
    partes = resp.iter_content(chunk_size=64 * 1024)
    try:
      primera_parte = next(partes, b"")
    except requests.RequestException as error:
      raise _FalloVerificacion(_motivo_error_red(error)) from error
    if not primera_parte:
      raise _FalloVerificacion("vacio")

    content_type = resp.headers.get("content-type", "").lower()
    inicio = primera_parte.lstrip(b"\xef\xbb\xbf \t\r\n")
    es_playlist = (
        urlsplit(resp.url).path.lower().endswith(".m3u8")
        or "mpegurl" in content_type
        or inicio.startswith(b"#EXTM3U")
    )
    if not es_playlist:
      es_tipo_texto = (
          content_type.startswith("text/") or "application/json" in content_type
      )
      if _es_html(content_type, primera_parte):
        raise _FalloVerificacion("html")
      if permitir_directo and not es_tipo_texto:
        return True
      raise _FalloVerificacion("no-reproducible")
    if not inicio.startswith(b"#EXTM3U"):
      raise _FalloVerificacion("playlist-invalida")

    playlist = _leer_playlist(resp, primera_parte)
    if playlist is None:
      raise _FalloVerificacion("playlist-grande")

    entrada, es_variante = _primera_entrada_hls(playlist)
    if not entrada:
      raise _FalloVerificacion("playlist-vacia")

    entrada_url = urljoin(resp.url, entrada)
    if es_variante:
      if profundidad >= MAX_PLAYLIST_DEPTH:
        raise _FalloVerificacion("demasiados-niveles")
      return _verificar_hls(entrada_url, headers, timeout, profundidad + 1)

  with _abrir_url(entrada_url, headers, timeout) as segmento:
    try:
      contenido = next(segmento.iter_content(chunk_size=64 * 1024), b"")
    except requests.RequestException as error:
      raise _FalloVerificacion(_motivo_error_red(error)) from error
    content_type = segmento.headers.get("content-type", "").lower()
    if not contenido:
      raise _FalloVerificacion("segmento-vacio")
    if _es_html(content_type, contenido):
      raise _FalloVerificacion("html")
    return True


def _motivo_transitorio(motivo):
  return motivo in MOTIVOS_TRANSITORIOS or motivo.startswith("http-5")


def verificar_stream_detallado(canal, timeout=5, reintentos=1):
  """Comprueba un stream y devuelve activo, motivo y latencia."""
  metadatos, url = canal
  headers = {
      "User-Agent": (
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
      )
  }
  inicio = time.monotonic()
  motivo = "desconocido"
  intentos = 1 + max(0, int(reintentos))
  try:
    _validar_url_stream(url)
  except _FalloVerificacion as error:
    return (
        False, metadatos, url, error.motivo, time.monotonic() - inicio
    )
  except ValueError:
    return (
        False, metadatos, url, "url-invalida", time.monotonic() - inicio
    )
  for intento in range(intentos):
    try:
      activo = _verificar_hls(
          url, headers, timeout, permitir_directo=True
      )
      if activo:
        return True, metadatos, url, "activo", time.monotonic() - inicio
    except _FalloVerificacion as error:
      motivo = error.motivo
    except requests.RequestException as error:
      motivo = _motivo_error_red(error)
    except ValueError:
      motivo = "url-invalida"
    if not _motivo_transitorio(motivo) or intento == intentos - 1:
      break
    time.sleep(min(1.0 * (intento + 1), 3.0))
  return False, metadatos, url, motivo, time.monotonic() - inicio


def verificar_stream(canal, timeout=5, reintentos=1):
  """
    Comprueba que la URL entrega contenido reproducible o un HLS con segmento válido.
    """
  activo, metadatos, url, _, _ = verificar_stream_detallado(
      canal, timeout, reintentos
  )
  return (activo, metadatos, url)


def procesar_carpeta_script(nombre_salida="lista_limpia.m3u", max_hilos=20):
  carpeta_script = Path(__file__).resolve().parent
  ruta_salida = carpeta_script / nombre_salida

  archivos_m3u = [
      archivo
      for archivo in carpeta_script.iterdir()
      if archivo.is_file()
      and archivo.suffix.lower() in {".m3u", ".m3u8"}
      and archivo.name != nombre_salida
  ]

  if not archivos_m3u:
    print(f"No se encontraron archivos .m3u o .m3u8 en: {carpeta_script}")
    return

  print(f"Carpeta escaneada: {carpeta_script}")
  print(f"Archivos encontrados ({len(archivos_m3u)}):")
  for arch in archivos_m3u:
    print(f"  - {arch.name}")

  procesar_archivos(archivos_m3u, ruta_salida, max_hilos)


def _crear_copia_seguridad(ruta_salida):
  """Copia la lista actual en backups/filtro-AAAAMMDD-HHMMSS."""
  base = ruta_salida.parent / "backups" / (
      f"filtro-{datetime.now():%Y%m%d-%H%M%S}"
  )
  carpeta = base
  indice = 2
  while carpeta.exists():
    carpeta = base.with_name(f"{base.name}-{indice}")
    indice += 1
  carpeta.mkdir(parents=True)
  shutil.copy2(ruta_salida, carpeta / ruta_salida.name)


def _guardar_lista(ruta_salida, canales_activos):
  """Escribe el M3U de forma atómica y con copia de seguridad."""
  ruta_salida = Path(ruta_salida)
  ruta_salida.parent.mkdir(parents=True, exist_ok=True)
  contenido = "#EXTM3U\n" + "".join(
      f"{metadatos}\n{url}\n" for metadatos, url in canales_activos
  )
  if ruta_salida.is_file():
    actual = ruta_salida.read_text(encoding="utf-8", errors="ignore")
    if actual == contenido:
      return
    _crear_copia_seguridad(ruta_salida)

  temporal = ruta_salida.with_name(f".{ruta_salida.name}.tmp")
  try:
    temporal.write_text(contenido, encoding="utf-8")
    temporal.replace(ruta_salida)
  finally:
    if temporal.exists():
      temporal.unlink()


def procesar_archivos(archivos_m3u, ruta_salida, max_hilos=20):
  todos_los_canales = []
  urls_vistas = set()

  for arch in archivos_m3u:
    contenido = cargar_contenido_m3u(arch)
    canales = parsear_m3u(contenido)
    for metadatos, url in canales:
      if url not in urls_vistas:
        urls_vistas.add(url)
        todos_los_canales.append((metadatos, url))

  total = len(todos_los_canales)
  if total == 0:
    print("Los archivos encontrados no contienen enlaces válidos.")
    return

  print(
      f"\nTotal de canales únicos a verificar: {total} (usando {max_hilos}"
      " hilos)..."
  )
  canales_activos = []

  with ThreadPoolExecutor(max_workers=max_hilos) as executor:
    futuros = {
        executor.submit(verificar_stream, canal): canal
        for canal in todos_los_canales
    }

    for i, futuro in enumerate(as_completed(futuros), 1):
      activo, metadatos, url = futuro.result()
      if activo:
        canales_activos.append((metadatos, url))
        estado = "ACTIVO"
      else:
        estado = "CAÍDO "

      nombre_canal = metadatos.split(",")[-1][:35]
      print(f"[{i}/{total}] [{estado}] {nombre_canal}")

  _guardar_lista(ruta_salida, canales_activos)

  print(
      "\nProceso terminado: "
      f"{len(canales_activos)}/{total} canales activos guardados en"
      f" '{ruta_salida}'."
  )


if __name__ == "__main__":
  parser = argparse.ArgumentParser(
      description="Comprueba los streams de archivos M3U locales."
  )
  parser.add_argument(
      "--entrada",
      type=Path,
      action="append",
      help="Archivo M3U a comprobar; se puede repetir.",
  )
  parser.add_argument(
      "--salida",
      type=Path,
      help="Ruta del M3U de salida (obligatoria con --entrada).",
  )
  parser.add_argument("--hilos", type=int, default=20)
  args = parser.parse_args()

  if args.entrada:
    if not args.salida:
      parser.error("--salida es obligatoria cuando se especifica --entrada")
    if args.hilos < 1:
      parser.error("--hilos debe ser mayor que cero")
    procesar_archivos(args.entrada, args.salida, args.hilos)
  else:
    if args.salida or args.hilos != 20:
      parser.error("--salida y --hilos requieren al menos un --entrada")
    procesar_carpeta_script()