export const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export const fold = s => String(s ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

// Tono estable a partir del texto para que el respaldo de las tarjetas sin
// imagen tenga identidad propia sin assets externos ni aleatoriedad.
export function tileHue(value) {
  const text = String(value || "").trim() || "iptv";
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 33 + text.charCodeAt(i)) >>> 0;
  return hash % 360;
}

export function initialsOf(value, max = 2) {
  const parts = String(value || "").trim().split(/\s+/).filter(Boolean).slice(0, max);
  const initials = parts.map(part => part[0] || "").join("").toUpperCase();
  return initials || "TV";
}

export const favoriteIcon = `<svg class="ui-icon favorite-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9z"/></svg>`;

export const pct = p => {
  if (!p) return 0;
  const a = Date.parse(p.start), b = Date.parse(p.stop);
  return Math.max(0, Math.min(100, ((Date.now() - a) / (b - a)) * 100));
};

// Las tarjetas usan una versión reducida del póster; la ficha conserva la grande.
export function posterGridUrl(url) {
  const value = String(url || "");
  if (!/image\.tmdb\.org\/t\/p\//.test(value)) return value;
  return value
    .replace("/t/p/w500/", "/t/p/w342/")
    .replace("/t/p/w600_and_h900_bestv2/", "/t/p/w342/")
    .replace("/t/p/w780/", "/t/p/w342/")
    .replace("/t/p/original/", "/t/p/w342/");
}

// Limita los fondos (backdrop) a w780 para reducir ~63% la RAM de bitmaps
// decodificados en Chromecast/TV de 2 GB manteniendo nitidez en 1080p.
export function backdropUrl(url) {
  const value = String(url || "");
  if (!/image\.tmdb\.org\/t\/p\//.test(value)) return value;
  return value
    .replace("/t/p/original/", "/t/p/w780/")
    .replace("/t/p/w1280/", "/t/p/w780/");
}

export function posterSrcset(url) {
  const value = String(url || "");
  if (!/image\.tmdb\.org\/t\/p\//.test(value)) return "";
  const small = posterGridUrl(value);
  if (small === value) return "";
  return `${small} 342w`;
}

export const favButton = (id, favs) => {
  const on = favs?.has(id);
  return `<button type="button" class="fav-btn" data-focus data-fav="${esc(id)}" aria-pressed="${on}" aria-label="${on ? "Quitar de favoritos" : "Añadir a favoritos"}">${favoriteIcon}</button>`;
};

export function PosterCard({ type = "vod", value, title, poster = "", posterIsLogo = false, fallback = "PELÍCULA", caption = "", rating = 0, favoriteId = "", favs, ariaLabel = title } = {}) {
  const isSeries = type === "series";
  const attr = isSeries ? "data-series" : "data-id";
  const imageSrc = posterGridUrl(poster);
  const hue = tileHue(title || value);
  const monogram = initialsOf(title || fallback || value);
  const kindLabel = type === "series" ? "Serie" : "Película";
  const image = poster
    ? `<img src="${esc(imageSrc)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onload="this.parentElement.classList.add('has-image')" onerror="this.remove();this.parentElement.classList.remove('has-image')">`
    : "";
  return `<div class="poster-card-wrap">
    <button type="button" class="poster-card" data-focus ${attr}="${esc(value)}"${isSeries ? "" : ` data-type="${esc(type)}"`} aria-label="${esc(ariaLabel)}">
      <span class="poster-artwork${posterIsLogo ? " logo-fallback" : ""}" style="--h:${hue}">
        ${image}<span class="poster-artwork-fallback" aria-hidden="true"><b>${esc(monogram)}</b><em>${esc(kindLabel)}</em></span>
      </span>
      <span class="poster-card-info">
        <span class="poster-title">${esc(title)}</span>
        <span class="poster-caption">${esc(caption)}</span>
        ${Number(rating) > 0 ? `<span class="poster-rating">★ ${esc(Number(rating).toFixed(1))}</span>` : '<span class="poster-rating" hidden></span>'}
      </span>
    </button>
    ${favoriteId ? favButton(favoriteId, favs) : ""}
  </div>`;
}

// Canales en vivo como tiles 16:9: logo centrado sobre un fondo derivado del
// nombre y, si la lista no trae logo, monograma con el mismo tono.
export function LiveCard(channel) {
  const hue = tileHue(channel.name || channel.group || channel.id);
  const monogram = initialsOf(channel.name || channel.group || "TV");
  const group = channel.group && channel.group !== "Sin categoría" ? channel.group : "";
  const image = channel.logo
    ? `<img src="${esc(channel.logo)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onload="this.parentElement.classList.add('has-image')" onerror="this.remove();this.parentElement.classList.remove('has-image')">`
    : "";
  return `<div class="live-card-wrap">
    <button type="button" class="live-card" data-focus data-id="${esc(channel.id)}" data-type="${esc(channel.type || "live")}" aria-label="${esc(channel.name)}${group ? `, ${esc(group)}` : ""}">
      <span class="live-art" style="--h:${hue}">
        ${image}<span class="live-fallback" aria-hidden="true">${esc(monogram)}</span>
      </span>
      <span class="live-info">
        <span class="live-name">${esc(channel.name)}</span>
        <span class="live-group">${esc(group || "Sin categoría")}</span>
      </span>
    </button>
  </div>`;
}

const PAGE_HEADS = {
  live: ["En vivo", "Canales disponibles ahora mismo."],
  vod: ["Películas", "Explora el catálogo y elige qué ver."],
  favs: ["Mi lista", "Tus películas, series y canales favoritos."],
};

export function ChannelGrid(channels, { view, q, movieMetadata = new Map() } = {}) {
  const head = PAGE_HEADS[view]
    ? `<header class="page-head"><h1>${PAGE_HEADS[view][0]}</h1><p>${PAGE_HEADS[view][1]}</p></header>`
    : "";
  if (!channels.length) {
    const msg = q
      ? "No hay resultados para tu búsqueda."
      : view === "vod"
        ? 'No hay contenido VOD para mostrar. Revisa que la lista M3U indique group-title="VOD" o tvg-type="movie".'
        : view === "favs"
          ? "Todavía no tienes favoritos. Pulsa F o Menú en un canal, o añade una película desde su ficha."
          : "No hay canales para mostrar.";
    return `${head}<div class="empty">${msg}</div>`;
  }
  return `${head}<div class="${view === "vod" ? "catalog-grid" : "grid"}">${channels.map(c => {
    if (c.type === "vod") {
      const meta = movieMetadata.get(c.id);
      const hasPoster = !!meta?.poster_url;
      return PosterCard({
        type: "vod",
        value: c.id,
        title: meta?.title || c.name,
        poster: meta?.poster_url || c.logo || "",
        posterIsLogo: !hasPoster && !!c.logo,
        fallback: "PELÍCULA",
        caption: meta?.year || c.group || "Película",
        rating: meta?.rating,
      });
    }
    return LiveCard(c);
  }).join("")}</div>`;
}
