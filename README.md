# IPTV Local Platform

Backend FastAPI + frontend web (HLS.js) + wrapper Capacitor para Android TV.

## Backend
```bash
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cd ..
EPG_SOURCE="http://tu-servidor/guia.xml.gz" \
  uvicorn backend.app.main:app --host 0.0.0.0 --port 8000
```
Abre `http://IP-DEL-SERVIDOR:8000` desde cualquier dispositivo de la LAN.
Si no se define `M3U_SOURCE`, se combinan `backend/data/canales_activos.m3u` y `backend/data/peliculas_activas.m3u` (se eliminan entradas duplicadas); si ninguna existe, se carga `backend/data/sample.m3u`.
Las listas y enlaces personales están excluidos de Git. Puedes reemplazar el origen local definiendo `M3U_SOURCE` con otra ruta o URL; para elegir varias fuentes, sepáralas por `;`.
El contenido VOD se identifica
por `tvg-type="movie"`, grupos como `VOD`/`Películas`, duración finita o rutas/extensiones típicas.
Los grupos `Movies` con `tvg-id` se conservan como canales lineales para no confundir canales de cine con películas a demanda.

La guía requiere una fuente XMLTV: configura `EPG_SOURCE` con la URL o ruta del XML/XML.GZ; admite varias fuentes separadas por `;`.
Si no se configura, el servidor intenta cargar archivos `.xml`, `.xmltv`, `.xml.gz` o `.xmltv.gz` desde `backend/data/`.
Los `tvg-id` de la M3U deben coincidir con los `channel id` del XMLTV.

### Imágenes y fichas con TMDB (opcional)
En **Películas**, al seleccionar una película se abre una ficha con póster, sinopsis, géneros, duración, valoración y reparto antes de reproducir. En **Series**, TMDB aporta pósteres al catálogo y una imagen de fondo, sinopsis, valoración y géneros a la vista de cada serie; los capítulos siguen reproduciéndose desde la lista M3U.

La ficha de cada película muestra el reparto con fotos y nombres; al pulsar un actor se abre su vista con foto, nombre y una grilla solo con las películas y series de su filmografía que existen en tu catálogo local (se enlazan por `tmdb_id` cuando la caché o el `tvg-tmdb` de la lista lo aportan, o por título y año normalizados). Las tarjetas reutilizan la ficha y la vista de serie para reproducir desde ahí.

En **Inicio** se muestran filas horizontales con «Continuar viendo», «Mi lista» (cuando hay favoritos), Películas, Series, Canales en vivo y categorías destacadas, cada una con una tarjeta «Ver todo» al final; los pósteres y fichas se cargan solo al acercarse a la vista y el catálogo completo termina de llegar en segundo plano (primero canales en vivo y después VOD y series). El selector de pestañas mantiene las vistas completas con «Mostrar más».

Con mando o teclado, las flechas recorren cada fila sin saltar a otra, arriba/abajo mantienen la columna y el foco y el desplazamiento de las filas se conservan al recargar el catálogo o al volver de una ficha o del reproductor. Regresar de una categoría abierta desde Inicio devuelve directamente a Inicio con el foco en su tarjeta «Ver todo».

El buscador superior abre un panel dedicado de búsqueda global (películas, series y canales) con el atajo `/` o el botón **Buscar**; recuerda las últimas búsquedas y permite cerrar con **Atrás** o **Esc** sin cambiar de vista. Ignora mayúsculas, tildes, signos y artículos, tolera pequeñas erratas y encuentra equivalencias español/inglés como «spider man» ↔ «el hombre araña», «vengadores» ↔ «avengers» o «caballero de la noche» ↔ «batman». Ordena por relevancia y agrupa variantes duplicadas; si TMDB está configurado, amplía además con sus títulos alternativos y muestra un bloque de **Actores** encontrados cuyo perfil abre su filmografía disponible en el catálogo. Las búsquedas de actores y sus créditos usan `GET /api/v1/person/search?q=...` y `GET /api/v1/person/{person_id}/credits` (idioma `es-MX`), con caché SQLite separada por búsqueda, ficha y filmografía.
Para rellenar la ficha, copia `.env.example` a `.env` en la raíz del proyecto y pega tu clave de API v3 (o tu Read Access Token v4) de [TMDB](https://www.themoviedb.org/settings/api):

```bash
cp .env.example .env
# edita .env y rellena TMDB_API_KEY=tu_clave
uvicorn backend.app.main:app --host 0.0.0.0 --port 8000
```

El backend carga `.env` automáticamente al arrancar (las variables reales del entorno tienen prioridad). También puedes pasarla directamente:

```bash
TMDB_API_KEY="tu_clave" uvicorn backend.app.main:app --host 0.0.0.0 --port 8000
```

- Si no hay clave, conexión o coincidencia, la app sigue funcionando: conserva los logos de la lista y permite reproducir las películas y capítulos.
- Solo se envían a TMDB el título limpio y el año cuando existe; nunca la URL del stream ni datos personales. La clave se queda en el backend y no se expone en el navegador.
- Fichas e imágenes se guardan en caché en SQLite (`TMDB_CACHE_TTL`, por defecto 30 días) y se vacían al pulsar actualizar o `POST /api/v1/refresh`. `TMDB_LANG` (por defecto `es-ES`) elige el idioma de los textos.
- No guardes la clave en Git: `.env` está ignorado y `.env.example` solo contiene valores vacíos.

### Filtrar listas por idioma (español e inglés)
El script `backend/data/filtrar_idiomas.py` conserva solo canales, películas y series en español o inglés. Usa el país de `tvg-id`, el idioma original de TMDB cuando existe `tvg-tmdb` y, como respaldo, heurísticas sobre el título, el grupo y la sinopsis:

```bash
python backend/data/filtrar_idiomas.py --dry-run          # simula y muestra el recuento
python backend/data/filtrar_idiomas.py --apply            # escribe los cambios
python backend/data/filtrar_idiomas.py --apply --no-tmdb  # sin consultar TMDB
```

Por defecto procesa todos los `.m3u` de `backend/data/` excepto `sample.m3u`. Antes de sobrescribir una lista crea una copia en `backend/data/backups/idiomas-AAAAMMDD-HHMMSS/` (ignorada por Git). Después de aplicarlo, reinicia el backend o pulsa actualizar para recargar las listas.

### Scraper y verificación offline (opcional)
`backend/data/buscar_peliculas.py` y `backend/data/filtro.py` permiten buscar, filtrar y verificar listas M3U desde la carpeta local o desde la web:

```bash
cd backend/data
python buscar_peliculas.py --dry-run --hilos 10       # extrae y filtra por idioma sin verificar ni escribir
python buscar_peliculas.py --revisar-cada-horas 12    # reutiliza streams activos recientes del catálogo
python filtrar_idiomas.py --dry-run
```

- El escaneo local ignora `backups/`, `.venv/`, `.git/` y `__pycache__/`.
- El filtro de idioma (español/inglés) se aplica antes de verificar streams; `--no-tmdb` desactiva la consulta a TMDB.
- La verificación bloquea URLs locales/enlaces internos, limita la concurrencia por servidor, reintenta fallos transitorios y guarda el estado en un catálogo SQLite (`catalogo_scraping.db`, ignorado por Git) para no repetir comprobaciones recientes.
- Las listas se escriben de forma atómica y, antes de reemplazarlas, se guarda una copia en `backend/data/backups/scraping-AAAAMMDD-HHMMSS/` (o `filtro-...`). Las copias y los `.db` están ignorados por Git.
- Pruebas: `cd backend/data && python -m unittest test_buscar_peliculas`.

Docker: `docker build -f backend/Dockerfile -t iptv-local . && docker run -p 8000:8000 --env-file .env iptv-local`

## APK Android TV
```bash
cd android-wrapper && npm install
npm run sync
npx cap open android      # abrir en Android Studio
export JAVA_HOME="$HOME/.local/jdks/temurin-17"
export ANDROID_HOME="$HOME/.local/android-sdk"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
cd android && ./gradlew assembleDebug
```
El APK de prueba se genera en `android-wrapper/android/app/build/outputs/apk/debug/app-debug.apk`.
Requiere JDK 17 y Android SDK Platform 34 con Build Tools 34.0.0.
En `AndroidManifest.xml` añade a `<activity>`/`<application>`:
- `android:hardwareAccelerated="true"` y `android:usesCleartextTraffic="true"`
- `<uses-feature android:name="android.software.leanback" android:required="false"/>`
- `<category android:name="android.intent.category.LEANBACK_LAUNCHER"/>` en el intent-filter
Al abrir la app por primera vez pide la dirección del servidor (ej. `http://192.168.1.50:8000`).

En Android la reproducción usa Media3/ExoPlayer nativo mediante el plugin `NativePlayer` (sin HLS.js en WebView). El reproductor incluye controles propios que se ocultan solos a los 4 s: barra superior con volver, título y distintivo EN VIVO; barra inferior con progreso solo en VOD, ±10 s, canal anterior/siguiente en vivo y botón de ajustes. El panel de ajustes se muestra como overlay en la misma ventana (Audio, Subtítulos, Calidad, Velocidad en VOD y Pantalla: Ajustar/Rellenar/Zoom) y recuerda el modo de pantalla y la posición de reproducción. La pestaña **Historial** guarda localmente el progreso de películas y capítulos, permite continuar donde se dejaron y, al terminar un capítulo, inicia automáticamente el siguiente de la serie. Subtítulos grandes, audio focus automático y overlay de error en español con Reintentar/Salir.

### Actualizar la app desde Android (sin USB)
La app muestra un botón de descarga en la barra superior que abre **Actualizar aplicación**. Allí comprueba la versión publicada por el backend (`GET /api/v1/app/version`), descarga el APK (`GET /api/v1/app/apk`) y abre el instalador del sistema; la primera vez Android pide permitir «Instalar apps desconocidas» para IPTV Local. El APK se descarga desde el propio servidor de la LAN y la actualización conserva favoritos y configuración.

Para publicar una versión nueva:
1. Sube `versionCode` y `versionName` en `android-wrapper/android/app/build.gradle`.
2. Genera el APK (`npm run sync` en `android-wrapper` y `./gradlew assembleDebug` en `android-wrapper/android`). El backend lee la versión de `build.gradle` y sirve por defecto `android-wrapper/android/app/build/outputs/apk/debug/app-debug.apk` sin reiniciarse.
3. En la tablet pulsa el botón de actualizar; el APK debe estar firmado con la misma clave que la versión instalada (el APK debug usa la clave debug local).

Rutas configurables en `.env`: `APK_PATH` (ruta del APK servido), `APK_BUILD_GRADLE` (para leer la versión) y, si hace falta, `APK_VERSION` / `APK_VERSION_CODE`. Si el backend corre en Docker, monta el APK con `-v "$PWD/android-wrapper/android/app/build/outputs/apk/debug:/apk:ro"` y define `APK_PATH=/apk/app-debug.apk`. No expongas estos endpoints a Internet: cualquiera con acceso a la LAN podría descargar el APK.

## Controles
Flechas: mover foco · Enter: abrir/seleccionar · ↑/↓ con los controles ocultos o Canal +/−: cambiar canal ·
Esc/Atrás: cerrar ajustes, salir del reproductor, cerrar la ficha o volver · F o tecla Menú: favorito (en el reproductor nativo, Menú abre los ajustes).
En **Películas**, Enter abre la ficha de TMDB (si está configurada) y **Ver ahora** inicia la reproducción.

## Notas
- El proxy `/stream/proxy` reescribe listas .m3u8 para que segmentos y claves pasen también por el servidor. No lo expongas a Internet (cualquiera podría usarlo como relay).
- HLS.js está incluido en `frontend/public/vendor/hls.min.js` (se copia a `dist/vendor/` y lo cachea el service worker), así que la app no depende de un CDN para funcionar.
- El backend comprime las respuestas con gzip y sirve `/api/v1/channels` con ETag y `Cache-Control: no-cache`, de modo que el navegador reutiliza el catálogo sin volver a descargar 23 MB si no cambió. Admite además `?type=live`, `?type=vod` y `?type=series` (o varios separados por comas) para cargar el catálogo por partes, y `?compact=1` para entregar series en formato columnar (`series-v1`).
- La precarga de la siguiente fila de **Inicio** usa `POST /api/v1/metadata/batch` (`{"movies": ["channel_id"], "series": ["título"]}`, máximo 32 títulos y concurrencia 3) para resolver varios títulos en una sola petición; cada resultado se guarda en la misma caché SQLite que las fichas individuales.
- La interfaz sigue un lenguaje visual enfocado en TV (tokens en `styles.css`, tarjetas 2:3 y tiles 16:9, foco blanco unificado, esqueletos de carga, hero con metadatos progresivos, cabecera que cambia con el scroll y transición entre vistas). En Android el reproductor es el nativo; el reproductor web (`MediaPlayer.js`) cubre el uso desde navegador.
- En el cliente web, los datos derivados de **Inicio** se memoizan por catálogo, la guía EPG evita re-renderizar si no cambió y el índice de búsqueda se construye en segundo plano en tuplas compactas; en Android TV, `NativePlayer` usa `SurfaceView` con `DefaultLoadControl` de 15–45 s (`15000/45000/2000/4000`, priorizando tiempo sobre tamaño), back-buffer de 5 s, `DefaultRenderersFactory` con renderizadores de extensión y fallback de decodificador (`org.jellyfin.media3:media3-ffmpeg-decoder` para audio AC-3/E-AC-3/DTS), `AudioAttributes` de película con foco de audio y pista preferida en español (`es-MX`, `es-419`, `es`). El panel nativo de **Ajustes** (botón de engranaje o tecla Menú) permite elegir con el mando audio, subtítulos, calidad, velocidad (0.75x–2x) y modo de pantalla (Ajustar/Rellenar/Zoom); mientras el diálogo nativo está abierto el WebView se oculta con `display:none` para no componer el catálogo detrás. Al enfocar la barra de tiempo se resalta con un pulgar y una pista más visibles, y **Izquierda/Derecha** retroceden o avanzan en pasos de 10 s con vista previa de la nueva posición antes de aplicar el salto, sin necesidad de usar los botones −10/+10.
- No se usó Tailwind: el CSS es propio (`src/styles.css`) para que el APK funcione sin CDN.
- Las fichas usan datos e imágenes de TMDB mostrando su atribución; si se usa la API, respeta sus términos de uso.
