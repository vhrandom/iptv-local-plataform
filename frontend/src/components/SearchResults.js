import { esc, PosterCard, LiveCard } from "./ChannelGrid.js?v=46";


export function SearchResults(channels, {
  q = "", movieMetadata = new Map(), seriesMetadata = new Map(),
  seriesIndex = new Map(), visibleLimit = 100, compact = false,
} = {}) {
  if (!channels.length) {
    return `<div class="empty">
      <p>No hay resultados para “${esc(q)}”.</p>
      <p class="t">Prueba con otro título, género o canal.</p>
      <button type="button" class="btn" data-focus data-search-clear>Borrar búsqueda</button>
    </div>`;
  }

  const movies = [];
  const live = [];
  const series = new Map();
  for (const channel of channels) {
    if (channel.type === "vod") movies.push(channel);
    else if (channel.type === "series") {
      const title = channel.series || channel.name || "Serie sin título";
      if (!series.has(title)) series.set(title, channel);
    } else {
      live.push(channel);
    }
  }

  const limit = Math.max(12, visibleLimit);
  const section = (title, total, body) => `<section class="search-section">
    <h2>${title}<span>${total}</span></h2>
    ${body}
  </section>`;

  let html = compact
    ? `<div class="search-panel-summary">
        <strong>${channels.length} ${channels.length === 1 ? "resultado" : "resultados"}</strong>
        <span>para “${esc(q)}”</span>
      </div>`
    : `<header class="catalog-head search-head">
    <p class="series-eyebrow">BÚSQUEDA</p>
    <h1>Resultados para “${esc(q)}”</h1>
    <p>${channels.length} ${channels.length === 1 ? "coincidencia" : "coincidencias"} en películas, series y canales.</p>
  </header>`;

  if (movies.length) {
    html += section("Películas", movies.length, `<div class="catalog-grid">${movies.slice(0, limit).map(channel => {
      const meta = movieMetadata.get(channel.id);
      const hasPoster = !!meta?.poster_url;
      return PosterCard({
        type: "vod",
        value: channel.id,
        title: meta?.title || channel.name,
        poster: meta?.poster_url || channel.logo || "",
        posterIsLogo: !hasPoster && !!channel.logo,
        fallback: "PELÍCULA",
        caption: meta?.year || channel.group || "Película",
        rating: meta?.rating,
      });
    }).join("")}</div>`);
  }

  if (series.size) {
    html += section("Series", series.size, `<div class="catalog-grid">${[...series.entries()].slice(0, limit).map(([title, channel]) => {
      const meta = seriesMetadata.get(title);
      const entry = seriesIndex.get(title);
      const count = entry?.episodeCount ?? 1;
      const seasons = entry?.seasons?.length || 1;
      const logo = entry?.logo || channel.logo || "";
      return PosterCard({
        type: "series",
        value: title,
        title: meta?.title || title,
        poster: meta?.poster_url || logo,
        posterIsLogo: !meta?.poster_url && !!logo,
        fallback: "SERIE",
        caption: `${seasons || 1} ${seasons === 1 ? "temporada" : "temporadas"} · ${count} capítulos`,
        rating: meta?.rating,
      });
    }).join("")}</div>`);
  }

  if (live.length) {
    html += section("Canales", live.length, `<div class="grid">${live.slice(0, limit).map(channel => LiveCard(channel)).join("")}</div>`);
  }

  if (movies.length > limit || series.size > limit || live.length > limit) {
    html += `<div class="load-more"><button type="button" class="btn primary" data-focus ${compact ? "data-search-more" : "data-load-more"}>Mostrar más resultados</button></div>`;
  }

  return html;
}
