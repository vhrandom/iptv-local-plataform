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

export function ChannelGrid(channels, { favs, epg, view, q } = {}) {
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
  return `<div class="grid">${channels.map(c => {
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
