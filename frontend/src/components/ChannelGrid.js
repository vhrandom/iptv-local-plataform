export const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export const fold = s => String(s ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

export const favoriteIcon = `<svg class="ui-icon favorite-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9z"/></svg>`;

export const pct = p => {
  if (!p) return 0;
  const a = Date.parse(p.start), b = Date.parse(p.stop);
  return Math.max(0, Math.min(100, ((Date.now() - a) / (b - a)) * 100));
};

export const favButton = (id, favs) => {
  const on = favs?.has(id);
  return `<button type="button" class="fav-btn" data-focus data-fav="${esc(id)}" aria-pressed="${on}" aria-label="${on ? "Quitar de favoritos" : "Añadir a favoritos"}">${favoriteIcon}</button>`;
};

export function PosterCard({ type = "vod", value, title, poster = "", posterIsLogo = false, fallback = "PELÍCULA", caption = "", rating = 0, favoriteId = "", favs, ariaLabel = title } = {}) {
  const isSeries = type === "series";
  const attr = isSeries ? "data-series" : "data-id";
  const image = poster
    ? `<img src="${esc(poster)}" alt="" loading="lazy" referrerpolicy="no-referrer" onload="this.parentElement.classList.add('has-image')" onerror="this.remove();this.parentElement.classList.remove('has-image')">`
    : "";
  return `<div class="poster-card-wrap">
    <button type="button" class="poster-card" data-focus ${attr}="${esc(value)}"${isSeries ? "" : ` data-type="${esc(type)}"`} aria-label="${esc(ariaLabel)}">
      <span class="poster-artwork${posterIsLogo ? " logo-fallback" : ""}">
        ${image}<span class="poster-artwork-fallback" aria-hidden="true">${esc(fallback)}</span>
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

export function ChannelGrid(channels, { favs, epg, view, q, movieMetadata = new Map() } = {}) {
  if (!channels.length) {
    const msg = q
      ? "No hay resultados para tu búsqueda."
      : view === "vod"
        ? 'No hay contenido VOD para mostrar. Revisa que la lista M3U indique group-title="VOD" o tvg-type="movie".'
        : view === "favs"
          ? "Todavía no tienes favoritos. Pulsa F, Menú o la estrella de un canal para añadirlo."
          : "No hay canales para mostrar.";
    return `<div class="empty">${msg}</div>`;
  }
  const catalogHeader = view === "vod"
    ? '<header class="catalog-head"><p class="series-eyebrow">CATÁLOGO</p><h1>Películas</h1><p>Descubre el catálogo y elige qué ver.</p></header>'
    : "";
  return `${catalogHeader}<div class="${view === "vod" ? "catalog-grid" : "grid"}">${channels.map(c => {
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
        favoriteId: c.id,
        favs,
      });
    }
    const now = epg?.[c.id]?.now;
    return `<div class="card-wrap">
      <button type="button" class="card" data-focus data-id="${esc(c.id)}" data-type="${esc(c.type)}">
        <span class="logo">${c.logo ? `<img src="${esc(c.logo)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}</span>
        <span class="name">${esc(c.name)}</span>
        <span class="now">${esc(now?.title || c.group || "Sin categoría")}</span>
        ${now ? `<span class="bar"><i style="width:${pct(now)}%"></i></span>` : ""}
      </button>
      ${favButton(c.id, favs)}
    </div>`;
  }).join("")}</div>`;
}
