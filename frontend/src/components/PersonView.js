import { esc, PosterCard, initialsOf, tileHue } from "./ChannelGrid.js?v=53";

const BACK_ICON = '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>';

export function PersonView(person, {
  movieMetadata = new Map(), seriesMetadata = new Map(),
} = {}) {
  const name = person?.name || "Actor";
  const profile = person?.profile_url || "";
  const hue = tileHue(name || person?.id || "actor");
  const loading = !!person?.loading;
  const error = person?.error || "";
  const data = person?.data || null;
  const items = Array.isArray(data?.items) ? data.items : [];
  const countText = loading || error
    ? ""
    : items.length
      ? `${items.length} ${items.length === 1 ? "título disponible" : "títulos disponibles"} en tu catálogo`
      : "";

  const hero = `<header class="person-hero">
    <button type="button" class="series-back" data-focus data-person-back aria-label="Volver">${BACK_ICON}<span>Volver</span></button>
    <div class="person-hero-head">
      <div class="person-hero-photo">
        <span aria-hidden="true">${esc(initialsOf(name))}</span>
        ${profile ? `<img src="${esc(profile)}" alt="Foto de ${esc(name)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}
      </div>
      <div class="person-hero-info">
        <p class="series-eyebrow">ACTOR</p>
        <h1>${esc(name)}</h1>
        ${countText ? `<p class="person-count">${esc(countText)}</p>` : ""}
      </div>
    </div>
  </header>`;

  if (loading) {
    const skeletons = '<div class="skeleton sk-card" aria-hidden="true"></div>'.repeat(7);
    return `<section class="person-view" style="--h:${hue}">
      ${hero}
      <div class="catalog-grid person-skeleton" aria-hidden="true">${skeletons}</div>
    </section>`;
  }

  if (error) {
    return `<section class="person-view" style="--h:${hue}">
      ${hero}
      <div class="empty error" role="alert">
        <p>No se pudo cargar la filmografía de ${esc(name)}.</p>
        <p class="t">${esc(error)}</p>
        <div class="dialog-actions center">
          <button type="button" class="btn primary" data-focus data-person-retry>Reintentar</button>
        </div>
      </div>
    </section>`;
  }

  if (!items.length) {
    const total = Number(data?.total_credits) || 0;
    return `<section class="person-view" style="--h:${hue}">
      ${hero}
      <div class="empty">
        <p>No hay películas ni series de ${esc(name)} en tu catálogo.</p>
        <p class="t">${total > 0
          ? `TMDB registra ${total} ${total === 1 ? "crédito" : "créditos"}, pero ninguno está en la lista actual.`
          : "La filmografía disponible en la app aparecerá aquí."}</p>
      </div>
    </section>`;
  }

  const cards = items.map(item => {
    if (item.media_type === "tv") {
      const title = item.series || item.local_title || item.title || "Serie";
      const meta = seriesMetadata.get(title);
      const poster = meta?.poster_url || item.poster_url || item.local_logo || "";
      return PosterCard({
        type: "series",
        value: title,
        title: meta?.title || item.title || title,
        poster,
        posterIsLogo: !meta?.poster_url && !item.poster_url && !!item.local_logo,
        fallback: "SERIE",
        caption: [item.year, item.character].filter(Boolean).join(" · ") || "Serie",
        rating: Number(meta?.rating) > 0 ? meta.rating : item.rating,
        ariaLabel: `${item.title || title}${item.year ? `, ${item.year}` : ""}`,
      });
    }
    const channelId = item.channel_id || "";
    if (!channelId) return "";
    const meta = movieMetadata.get(channelId);
    const poster = meta?.poster_url || item.poster_url || item.local_logo || "";
    return PosterCard({
      type: "vod",
      value: channelId,
      title: meta?.title || item.title || item.local_title || "Película",
      poster,
      posterIsLogo: !meta?.poster_url && !item.poster_url && !!item.local_logo,
      fallback: "PELÍCULA",
      caption: meta?.year || item.year || item.local_group || "Película",
      rating: Number(meta?.rating) > 0 ? meta.rating : item.rating,
      ariaLabel: `${item.title || item.local_title || "Película"}${item.year ? `, ${item.year}` : ""}`,
    });
  }).join("");

  return `<section class="person-view" style="--h:${hue}">
    ${hero}
    <div class="person-results">
      <h2>Disponibles en tu catálogo<span>${items.length}</span></h2>
      <div class="catalog-grid">${cards}</div>
    </div>
    <p class="series-credit">Datos e imágenes de <a href="https://www.themoviedb.org/" target="_blank" rel="noopener noreferrer">TMDB</a>.</p>
  </section>`;
}
