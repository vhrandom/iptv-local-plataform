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

### Fichas de películas con TMDB (opcional)
Al pulsar una película de la pestaña **Películas** se abre una ficha con póster, sinopsis, géneros, duración, valoración y reparto antes de reproducir; la reproducción se inicia con **Ver ahora**.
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

- Si no hay clave, no hay conexión o TMDB no encuentra la película, la app sigue funcionando y la ficha muestra un aviso; **Ver ahora** sigue disponible.
- Solo se envía a TMDB el título limpio y el año extraídos del nombre de la película; nunca la URL del stream ni datos personales. La clave se queda en el backend y no se expone en el navegador.
- Las fichas se guardan en caché en SQLite (`TMDB_CACHE_TTL`, por defecto 30 días) y se vacían al pulsar actualizar o `POST /api/v1/refresh`. `TMDB_LANG` (por defecto `es-ES`) elige el idioma de los textos.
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

## Controles
Flechas: mover foco · Enter: abrir/seleccionar · ↑/↓ con los controles ocultos o Canal +/−: cambiar canal ·
Esc/Atrás: salir del reproductor, cerrar la ficha o volver · F o tecla Menú: favorito.
En **Películas**, Enter abre la ficha de TMDB (si está configurada) y **Ver ahora** inicia la reproducción.

## Notas
- El proxy `/stream/proxy` reescribe listas .m3u8 para que segmentos y claves pasen también por el servidor. No lo expongas a Internet (cualquiera podría usarlo como relay).
- HLS.js se carga desde CDN en `index.html`; para uso 100 % offline, descarga el archivo a `public/` y cambia la ruta.
- No se usó Tailwind: el CSS es propio (`src/styles.css`) para que el APK funcione sin CDN.
- Las fichas usan datos e imágenes de TMDB mostrando su atribución; si se usa la API, respeta sus términos de uso.
