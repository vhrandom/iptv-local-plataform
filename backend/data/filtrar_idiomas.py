#!/usr/bin/env python3
"""Filtra listas M3U dejando solo contenido en español o inglés.

El idioma se deduce, por orden de prioridad, de:
1. La clave `tvg-tmdb` (si se consulta TMDB): idioma original es/en.
2. El país de `tvg-id` (.es, .mx, .us, .gb...).
3. El texto del título, grupo, sinopsis y reparto (palabras y alfabetos).

Uso:
    python filtrar_idiomas.py --dry-run          # solo muestra el resultado
    python filtrar_idiomas.py --apply            # escribe y crea copia de seguridad
    python filtrar_idiomas.py --apply --no-tmdb  # sin consultar TMDB

Por defecto procesa todos los .m3u de backend/data excepto sample.m3u.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

DATA_DIR = Path(__file__).resolve().parent
ROOT = DATA_DIR.parents[1]
SKIP_FILES = {"sample.m3u"}

ATTR = re.compile(r'([\w-]+)="([^"]*)"')
WORD = re.compile(r"[a-záéíóúüñçãõâêôàèìòùäöëïßœæ]+", re.IGNORECASE)
NON_LATIN = re.compile(
    "[\u0400-\u04FF\u0590-\u05FF\u0600-\u06FF\u0900-\u097F"
    "\u0980-\u09FF\u0A00-\u0A7F\u0A80-\u0AFF\u0B00-\u0B7F"
    "\u0B80-\u0BFF\u0C00-\u0C7F\u0C80-\u0CFF\u0D00-\u0D7F"
    "\u0E00-\u0E7F\u0E80-\u0EFF\u1000-\u109F\u10A0-\u10FF"
    "\u1100-\u11FF\u1200-\u137F\u3040-\u30FF\u3400-\u4DBF"
    "\u4E00-\u9FFF\uAC00-\uD7AF]"
)

SPANISH = set(
    """el la los las un una unos unas de del que y en con por para como pero
    sus al lo mas más está este esta entre cuando muy sin sobre tambien también
    hasta hay donde quien desde todo nos durante todos uno les ni contra otros
    ese eso ante ellos esto porque qué solo sólo sí tiene hacer fue ser son han
    era sido están estan tu tus su mi mis nuestro nuestra vuestro vuestra me te
    se os le lo""".split()
)
ENGLISH = set(
    """the and of to in a is that for it with as was on be at by this from or an
    are not but have has had they you we he she his her their its will would can
    could should about into over after before when where who which what how why
    all more some any no out up down then than so if because while during through
    between under again also just only very well back even still way take make
    get see know time people year good new first last long great little own other
    old right big high different small large next early young important few
    public bad same able""".split()
)
INDONESIAN = set(
    """yang dan di ini itu dengan untuk dari dalam tidak akan pada juga saya kamu
    kita mereka dia bisa sudah belum adalah sebagai oleh ke karena tapi tetapi
    atau jika saat setelah sebelum sedang masih hanya lebih paling sangat banyak
    semua setiap antara melalui terhadap tanpa hingga sampai secara tersebut
    merupakan memiliki menjadi membuat melakukan mendapatkan menggunakan melihat
    tahu ingin harus boleh ada tak lah kah pun dong sih aja gak nggak banget
    udah kayak biar buat sama lagi nanti sekarang tahun film cerita kisah cinta
    dunia anak seorang dua tiga kami kalian anda aku engkau nya para bagi atas
    kepada tentang dapat telah bukan jangan mari ayo ya punya orang hari baru
    cuma kok malah justru bahkan seperti bagaimanapun walaupun meskipun sehingga
    sedangkan namun sebab apabila ketika mengunjungi mencicipi pembawa acara mengupas
    balik masakan makanan minuman resep bahan dapur restoran tempat kota desa pulau
    jalan penonton pemain permainan hidangan sajian memasak mencoba membahas mengulas
    menceritakan bercerita menemukan termasuk terdiri berada tinggal rumah keluarga
    teman anak-anak orang hari malam pagi siang sore bulan minggu jam kali kemudian
    lalu besar kecil baik enak lezat pedas manis asin musik lagu cerita kisah film
    dunia hidup cinta persahabatan perjalanan pengalaman tantangan rahasia misteri
    hantu seram lucu seru menarik unik spesial terbaik pertama kedua ketiga terakhir
    saja kok deh nih tuh gimana kenapa mengapa bagaimana siapa kapan dimana mana
    daripada banget bgt sekali malah justru bahkan walaupun meskipun sehingga
    sedangkan namun sebab apabila ketika biar sama punya bikin bikinan jadi healing
    kalian kami kita kamu saya aku dia mereka anda engkau nya para""".split()
)
PORTUGUESE = set(
    """o a os as um uma de do da dos das em no na por para com que e é não se
    mais como mas foi ao ele ela entre depois sem mesmo aos ter seus quem nas me
    esse eles estão você tinha foram essa num nem suas meu às minha tem numa
    pelos elas havia seja qual será nós tenho lhe deles essas esses pelas este
    fosse dele também são""".split()
)
FRENCH = set(
    """le la les de des du un une et en est que qui dans pour pas sur au avec ne
    se ce il elle plus par son ses mais comme ou si leur ont cette aux être faire
    très tout tous aussi bien deux sans sous entre encore après avant depuis même
    autre autres peu beaucoup""".split()
)
GERMAN = set(
    """der die das und in den von zu mit sich des auf für ist im dem nicht ein
    eine als auch es an werden aus er hat dass sie nach wird bei einer um am sind
    noch wie einem über einen so zum war haben nur oder aber vor zur bis mehr
    durch man sein wurde sei welche ihre ihr wir ich sehr viele""".split()
)
ITALIAN = set(
    """il lo la i gli le un uno una di del della dei degli delle e ed in nel
    nella per con su che non si da dal al alla è sono come più ma anche questo
    questa tra fra dopo senza ha hanno era essere fare molto tutti""".split()
)
TURKISH = set(
    """ve bir bu da de için ile olan olarak çok daha gibi ne ama her kadar sonra
    önce şey var yok ben sen o biz siz onlar film dizi""".split()
)
DUTCH = set(
    """de het een en van in is dat op te met voor niet aan er om ook als dan maar
    bij of uit nog wordt door over ze hij zij wij jij ik u hun haar zijn was waren
    dit deze die""".split()
)
SWEDISH = set(
    """och det en ett att i på är av för med till den som har de inte om jag du
    han hon vi ni dom men eller så kan var sig från vid mot under över""".split()
)
POLISH = set(
    """i w na z do nie że się jest to od dla jak co tak ale po przez oraz już
    tylko może być są który która które ten ta te jego jej ich""".split()
)
ROMANIAN = set(
    """și în de la cu pe din nu o un una este sunt că mai dar sau dacă pentru fi
    fost are care""".split()
)
LANGUAGES = [
    ("es", SPANISH),
    ("en", ENGLISH),
    ("id", INDONESIAN),
    ("pt", PORTUGUESE),
    ("fr", FRENCH),
    ("de", GERMAN),
    ("it", ITALIAN),
    ("tr", TURKISH),
    ("nl", DUTCH),
    ("sv", SWEDISH),
    ("pl", POLISH),
    ("ro", ROMANIAN),
]

SPANISH_COUNTRIES = {
    "es", "mx", "ar", "cl", "co", "pe", "ve", "ec", "uy", "py", "bo",
    "cr", "cu", "do", "gt", "hn", "ni", "pa", "pr", "sv", "gq",
}
ENGLISH_COUNTRIES = {
    "us", "gb", "uk", "ie", "ca", "au", "nz", "za", "jm", "tt", "gy",
    "bz", "bs", "bb", "gd", "lc", "vc", "kn", "ag", "dm", "fj", "pg", "mt",
}
FOREIGN_HINT = re.compile(
    r"\b(?:germany|german|sweden|swedish|norway|norwegian|denmark|danish|"
    r"finland|finnish|france|french|italy|italian|poland|polish|russia|"
    r"russian|ukraine|ukrainian|turkey|turkish|india|indian|hindi|tamil|"
    r"telugu|malayalam|bengali|pakistan|urdu|arabic|arab|persian|iran|"
    r"china|chinese|japan|japanese|korea|korean|vietnam|vietnamese|thailand|"
    r"thai|indonesia|indonesian|malaysia|malay|philippines|tagalog|brazil|"
    r"brasil|brazilian|portugal|portuguese|romania|romanian|bulgaria|"
    r"bulgarian|czech|hungary|hungarian|serbia|serbian|croatia|croatian|"
    r"greece|greek|israel|hebrew|netherlands|dutch|belgium|belgian)\b",
    re.IGNORECASE,
)
FOREIGN_CODE_HINT = re.compile(r"\(\s*(?:br|de|se|no|dk|fi|fr|it|pl|ru|tr|in|id|my|ph|cn|jp|kr|vn|th|ro|bg|cz|hu|rs|hr|gr|il|nl|be)\s*\)", re.IGNORECASE)
# Sufijos de tvg-id como "Canal.us@Poland" o "Canal.us@BR": la señal es del
# país indicado aunque la cadena tenga origen estadounidense.
FOREIGN_FEEDS = {
    "br", "brazil", "brasil", "france", "poland", "czechrepublic", "czechia",
    "germany", "romania", "romaniahd", "hungary", "italy", "bulgary",
    "bulgaria", "ukraine", "russia", "turkey", "india", "indonesia",
    "portugal", "netherlands", "belgium", "denmark", "finland", "norway",
    "sweden", "greece", "israel", "japan", "korea", "china", "vietnam",
    "thailand", "malaysia", "philippines", "mexico?"  # "mexico" sí es español
}
FOREIGN_FEEDS.discard("mexico?")


def cargar_env(ruta: Path = ROOT / ".env") -> None:
    """Carga .env sin sobrescribir variables ya definidas en el entorno."""
    if not ruta.is_file():
        return
    for raw in ruta.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


def split_extinf(line: str) -> str:
    """Devuelve el título tras el separador de group-title o el último coma válido."""
    # Algunas listas tienen comillas sin escapar dentro de tvg-description; el
    # group-title suele seguir intacto y marca el separador real del título.
    for match in reversed(list(re.finditer(r'\bgroup-title="[^"]*"\s*,', line, re.IGNORECASE))):
        delimiter = match.end() - 1
        if not re.match(r"\s*[\w-]+\s*=", line[delimiter + 1:]):
            return line[delimiter + 1:].strip()
    quoted = escaped = False
    last = -1
    for index, char in enumerate(line):
        if char == '"' and not escaped:
            quoted = not quoted
        elif char == "," and not quoted:
            last = index
        if char == "\\" and quoted and not escaped:
            escaped = True
        else:
            escaped = False
    return line[last + 1:].strip() if last >= 0 else ""


def parse_blocks(text: str) -> tuple[list[str], list[list[str]]]:
    """Separa cabecera y bloques (EXTINF + líneas siguientes)."""
    header: list[str] = []
    blocks: list[list[str]] = []
    current: list[str] | None = None
    for line in text.splitlines():
        if line.lstrip().startswith("#EXTINF"):
            if current is not None:
                blocks.append(current)
            current = [line]
        elif current is not None:
            current.append(line)
        else:
            header.append(line)
    if current is not None:
        blocks.append(current)
    return header, blocks


def country_of(attrs: dict) -> str:
    tvg_id = attrs.get("tvg-id", "")
    match = re.search(r"\.([a-zA-Z]{2})(?:@|$)", tvg_id)
    return match.group(1).lower() if match else ""


def language_scores(text: str) -> Counter:
    words = WORD.findall(text.lower())
    scores = Counter()
    for name, vocabulary in LANGUAGES:
        scores[name] = sum(1 for word in words if word in vocabulary)
    # Sufijos muy frecuentes en indonesio/malayo.
    scores["id"] += sum(2 for word in words if len(word) >= 5 and word.endswith(("nya", "kan", "lah", "kah")))
    if re.search(r"[ñ¿¡]", text):
        scores["es"] += 3
    if re.search(r"[ãõ]", text):
        scores["pt"] += 2
    if re.search(r"[ß]", text):
        scores["de"] += 2
    if re.search(r"[ğışİ]", text):
        scores["tr"] += 2
    if re.search(r"[ąćęłńóśźż]", text, re.IGNORECASE):
        scores["pl"] += 2
    if re.search(r"[ăâîșț]", text, re.IGNORECASE):
        scores["ro"] += 2
    return scores


DESCRIPTION = re.compile(
    r'tvg-description="(.*?)"\s+(?=(?:director|cast|serie-title|tvg-logo|group-title|'
    r'tvg-season|tvg-episode|tvg-id|tvg-name|tvg-type|tvg-tmdb|http[\w-]*)\s*=)',
    re.IGNORECASE | re.DOTALL,
)


def description_of(extinf: str, attrs: dict) -> str:
    """Extrae la sinopsis aunque tenga comillas sin escapar."""
    match = DESCRIPTION.search(extinf)
    if match:
        return match.group(1)
    return attrs.get("tvg-description", "")


def classify(block: list[str], tmdb_languages: dict[str, str]) -> tuple[bool, str, str]:
    """Devuelve (conservar, motivo, título)."""
    extinf = block[0]
    attrs = dict(ATTR.findall(extinf))
    title = split_extinf(extinf)
    description = description_of(extinf, attrs)
    # La sinopsis pesa el doble: algunas listas traducen los títulos al inglés
    # pero mantienen la sinopsis en el idioma original del catálogo.
    description_part = f"{description} {description}" if description else ""
    text = " ".join(
        [
            title,
            description_part,
            attrs.get("group-title", ""),
            attrs.get("tvg-name", ""),
            attrs.get("serie-title", ""),
            attrs.get("director", ""),
            attrs.get("cast", ""),
        ]
    )

    declared = (attrs.get("tvg-language") or attrs.get("language") or "").strip().lower()
    if declared:
        if declared in {"es", "spa", "spanish", "español", "espanol", "castellano", "inglés", "ingles"}:
            return True, "idioma-declarado-es", title
        if declared in {"en", "eng", "english"}:
            return True, "idioma-declarado-en", title
        return False, "idioma-declarado-otro", title

    tmdb_id = attrs.get("tvg-tmdb", "").strip()
    if tmdb_id and tmdb_id in tmdb_languages:
        language = tmdb_languages[tmdb_id]
        if language in {"es", "en"}:
            return True, f"tmdb-{language}", title
        return False, "tmdb-otro", title

    tvg_id = attrs.get("tvg-id", "")
    feed_match = re.search(r"@([^@]+)$", tvg_id)
    feed = feed_match.group(1).strip().lower() if feed_match else ""
    if feed and feed in FOREIGN_FEEDS:
        return False, "feed-otro", title

    country = country_of(attrs)
    if country in SPANISH_COUNTRIES:
        return True, "pais-es", title
    if country in ENGLISH_COUNTRIES:
        return True, "pais-en", title
    if country:
        return False, "pais-otro", title

    latin_letters = sum(char.isalpha() for char in text)
    non_latin_letters = len(NON_LATIN.findall(text))
    if non_latin_letters >= 4 and non_latin_letters / max(latin_letters, 1) >= 0.15:
        return False, "escritura-no-latina", title

    label_text = " ".join([title, attrs.get("group-title", ""), attrs.get("tvg-name", "")])
    if FOREIGN_HINT.search(label_text) or FOREIGN_CODE_HINT.search(label_text):
        return False, "titulo-pais-otro", title

    scores = language_scores(text)
    best, best_score = scores.most_common(1)[0]
    spanish_english = max(scores["es"], scores["en"])
    if best in {"es", "en"} and best_score > 0:
        return True, f"texto-{best}", title
    if best == "id" and best_score >= 2 and best_score > spanish_english:
        return False, "texto-otro", title
    if best_score >= 3 and best not in {"es", "en"} and best_score > spanish_english:
        return False, "texto-otro", title
    return True, "desconocido", title


def _tmdb_get(tmdb_id: str, content_type: str, token: str) -> str:
    """Consulta TMDB y devuelve el idioma original, o "" si no se pudo."""
    endpoints = ["tv", "movie"] if content_type == "series" else ["movie", "tv"]
    headers = {"Accept": "application/json", "User-Agent": "IPTVLocal/1.0"}
    if token.startswith("eyJ"):
        headers["Authorization"] = f"Bearer {token}"
    for endpoint in endpoints:
        params = {"language": "es-ES"}
        if not token.startswith("eyJ"):
            params["api_key"] = token
        url = f"https://api.themoviedb.org/3/{endpoint}/{tmdb_id}?{urlencode(params)}"
        for attempt in range(3):
            try:
                with urlopen(Request(url, headers=headers), timeout=12) as response:
                    data = json.load(response)
                return str(data.get("original_language") or "").lower()
            except HTTPError as error:
                if error.code == 404:
                    break
                if error.code == 429 and attempt < 2:
                    time.sleep(1.5 * (attempt + 1))
                    continue
                if 500 <= error.code < 600 and attempt < 2:
                    time.sleep(1)
                    continue
                return ""
            except (URLError, TimeoutError, ValueError):
                if attempt < 2:
                    time.sleep(1)
                    continue
                return ""
    return ""


def cargar_idiomas_tmdb(blocks: list[list[str]], token: str, workers: int = 8) -> dict[str, str]:
    ids: dict[str, str] = {}
    for block in blocks:
        attrs = dict(ATTR.findall(block[0]))
        tmdb_id = attrs.get("tvg-tmdb", "").strip()
        if tmdb_id:
            content_type = (attrs.get("type") or attrs.get("tvg-type") or attrs.get("content-type") or "").lower()
            ids.setdefault(tmdb_id, content_type)
    if not ids:
        return {}

    print(f"Consultando TMDB para {len(ids)} títulos…")
    result: dict[str, str] = {}
    with ThreadPoolExecutor(max_workers=workers) as executor:
        futures = {
            executor.submit(_tmdb_get, tmdb_id, content_type, token): tmdb_id
            for tmdb_id, content_type in ids.items()
        }
        for index, future in enumerate(as_completed(futures), 1):
            language = future.result()
            if language:
                result[futures[future]] = language
            if index % 50 == 0 or index == len(futures):
                print(f"  {index}/{len(futures)} consultados")
    return result


def procesar_archivo(
    path: Path,
    tmdb_languages: dict[str, str],
    apply: bool,
    backup_dir: Path,
    show: int,
) -> tuple[int, int, Counter]:
    text = path.read_text(encoding="utf-8", errors="ignore")
    header, blocks = parse_blocks(text)
    kept: list[list[str]] = []
    removed: list[str] = []
    reasons: Counter = Counter()

    for block in blocks:
        keep, reason, title = classify(block, tmdb_languages)
        reasons[reason] += 1
        if keep:
            kept.append(block)
        else:
            removed.append(title)

    total = len(blocks)
    print(f"\n{path.name}: {total} entradas -> {len(kept)} conservadas, {len(removed)} eliminadas")
    print("  Motivos:", ", ".join(f"{key}={value}" for key, value in reasons.most_common()))
    if show and removed:
        print("  Ejemplos eliminados:")
        for title in removed[:show]:
            print(f"    - {title[:100]}")

    if apply and total and not kept:
        raise SystemExit(f"Cancelado: {path.name} quedaría vacío. Revisa el filtro.")

    if apply and removed:
        backup_dir.mkdir(parents=True, exist_ok=True)
        shutil.copy2(path, backup_dir / path.name)
        output = "\n".join(header + [line for block in kept for line in block]).rstrip() + "\n"
        temp = path.with_suffix(path.suffix + ".tmp")
        temp.write_text(output, encoding="utf-8")
        temp.replace(path)
    return len(kept), len(removed), reasons


def main() -> None:
    parser = argparse.ArgumentParser(description="Deja solo contenido en español o inglés en las listas M3U.")
    modo = parser.add_mutually_exclusive_group()
    modo.add_argument("--apply", action="store_true", help="Escribe los cambios y crea copia de seguridad.")
    modo.add_argument("--dry-run", action="store_true", help="Solo simula y muestra el resultado (opción por defecto).")
    parser.add_argument("--no-tmdb", action="store_true", help="No consulta TMDB; usa solo país y texto.")
    parser.add_argument("--files", nargs="*", help="Archivos M3U a procesar (por defecto todos menos sample.m3u).")
    parser.add_argument("--show", type=int, default=8, help="Ejemplos eliminados a mostrar por archivo.")
    parser.add_argument("--workers", type=int, default=8, help="Consultas TMDB en paralelo.")
    args = parser.parse_args()

    cargar_env()
    token = os.getenv("TMDB_API_KEY", "").strip()
    paths = [Path(item) if Path(item).is_absolute() else DATA_DIR / item for item in args.files] if args.files else [
        path for path in sorted(DATA_DIR.glob("*.m3u")) if path.name not in SKIP_FILES
    ]
    if not paths:
        raise SystemExit("No se encontraron listas M3U.")

    blocks_all: list[list[str]] = []
    for path in paths:
        _, blocks = parse_blocks(path.read_text(encoding="utf-8", errors="ignore"))
        blocks_all.extend(blocks)

    tmdb_languages: dict[str, str] = {}
    if not args.no_tmdb and token:
        tmdb_languages = cargar_idiomas_tmdb(blocks_all, token, max(1, args.workers))
    elif not token:
        print("Aviso: no hay TMDB_API_KEY; se usará solo el país y el texto.")

    backup_dir = DATA_DIR / "backups" / f"idiomas-{datetime.now():%Y%m%d-%H%M%S}"
    total_kept = total_removed = 0
    for path in paths:
        if not path.is_file():
            print(f"Aviso: no existe {path}")
            continue
        kept, removed, _ = procesar_archivo(path, tmdb_languages, args.apply, backup_dir, args.show)
        total_kept += kept
        total_removed += removed

    print(f"\nTotal: {total_kept} conservadas, {total_removed} eliminadas.")
    if args.apply:
        print(f"Copia de seguridad: {backup_dir}")
        print("Reinicia el backend o pulsa Actualizar para recargar las listas.")
    else:
        print("Modo simulación. Ejecuta con --apply para escribir los cambios.")


if __name__ == "__main__":
    main()
