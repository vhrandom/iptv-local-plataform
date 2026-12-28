import { esc, favButton, PosterCard, backdropUrl, tileHue } from "./ChannelGrid.js?v=51";

const BACK_ICON = '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>';
const PLAY_ICON = '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m8 5 12 7-12 7z" fill="currentColor" stroke="none"/></svg>';

const compareEpisodes = (a, b) =>
  (a.season ?? Number.MAX_SAFE_INTEGER) - (b.season ?? Number.MAX_SAFE_INTEGER) ||
  (a.episode ?? Number.MAX_SAFE_INTEGER) - (b.episode ?? Number.MAX_SAFE_INTEGER) ||
  a.name.localeCompare(b.name, "es");

const seasonsOf = entry => {
  if (Array.isArray(entry.seasons)) return entry.seasons;
  return [...new Set((entry.episodes || []).map(episode => episode.season).filter(value => value != null))]
    .sort((a, b) => a - b);
};
const countOf = entry => entry.episodeCount ?? entry.episodes?.length ?? 0;
const logoOf = entry => entry.logo || (entry.episodes || []).find(episode => episode.logo)?.logo || "";
const episodesOf = entry => typeof entry.getEpisodes === "function" ? entry.getEpisodes() : entry.episodes || [];

export function SeriesBrowser(channels, { selectedSeries, selectedSeason = "all", favs = new Set(), seriesMetadata = new Map(), visibleLimit = 100, seriesIndex } = {}) {
  let seriesEntries;
  if (seriesIndex instanceof Map && seriesIndex.size) {
    seriesEntries = [...seriesIndex.values()]
      .sort((a, b) => a.title.localeCompare(b.title, "es"));
  } else {
    const seriesMap = new Map();
    for (const channel of channels) {
      const title = channel.series || channel.name || "Serie sin título";
      let entry = seriesMap.get(title);
      if (!entry) seriesMap.set(title, entry = { title, episodes: [] });
      entry.episodes.push(channel);
    }
    seriesEntries = [...seriesMap.values()]
      .map(entry => {
        entry.episodes.sort(compareEpisodes);
        return entry;
      })
      .sort((a, b) => a.title.localeCompare(b.title, "es"));
  }

  if (!seriesEntries.length) {
    return `<section class="series-browser">
      <header class="page-head"><h1>Series</h1><p>Explora tus series y continúa con cualquier capítulo.</p></header>
      <div class="empty">No hay series para mostrar.</div>
    </section>`;
  }

  const current = selectedSeries
    ? seriesEntries.find(entry => entry.title === selectedSeries)
    : null;
  if (!current) {
    return `<section class="series-browser">
      <header class="page-head"><h1>Series</h1><p>Explora tus series y continúa con cualquier capítulo.</p></header>
      <div class="catalog-grid">${seriesEntries.slice(0, visibleLimit).map(entry => {
        const title = entry.title;
        const count = countOf(entry);
        const seasons = seasonsOf(entry);
        const meta = seriesMetadata.get(title);
        const fallbackLogo = logoOf(entry);
        return PosterCard({
          type: "series",
          value: title,
          title: meta?.title || title,
          poster: meta?.poster_url || fallbackLogo,
          posterIsLogo: !meta?.poster_url && !!fallbackLogo,
          fallback: "SERIE",
          caption: `${seasons.length} ${seasons.length === 1 ? "temporada" : "temporadas"} · ${count} capítulos`,
          rating: meta?.rating,
          ariaLabel: `${title}, ${seasons.length} temporadas, ${count} capítulos`,
        });
      }).join("")}</div>
      ${seriesEntries.length > visibleLimit ? `<div class="load-more"><button type="button" class="btn primary" data-focus data-load-more>Mostrar más series (${Math.min(visibleLimit, seriesEntries.length - visibleLimit)} de ${seriesEntries.length - visibleLimit})</button></div>` : ""}
    </section>`;
  }

  const title = current.title;
  const episodes = episodesOf(current);
  const meta = seriesMetadata.get(title);
  const seasons = seasonsOf(current);
  const selectedEpisodes = selectedSeason === "all"
    ? episodes
    : episodes.filter(episode => String(episode.season ?? "none") === selectedSeason);
  const background = meta?.backdrop_url
    ? `<img class="series-hero-backdrop" src="${esc(backdropUrl(meta.backdrop_url))}" alt="" loading="eager" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()">`
    : "";
  const renderedEpisodes = selectedEpisodes.slice(0, visibleLimit);
  const overview = String(meta?.overview || "").trim();
  const metaLine = [meta?.year, meta?.rating ? `★ ${Number(meta.rating).toFixed(1)}` : "", meta?.genres?.slice(0, 3).join(" · ") || ""]
    .filter(Boolean).map(value => `<span>${esc(value)}</span>`).join("");
  const hue = tileHue(meta?.title || title);

  return `<section class="series-browser series-detail">
    <div class="series-hero${meta?.backdrop_url ? "" : " is-poster"}" style="--h:${hue}">
      ${background}
      <div class="series-hero-shade" aria-hidden="true"></div>
      <button type="button" class="series-back" data-focus data-series-back aria-label="Volver a series">${BACK_ICON}<span>Todas las series</span></button>
      <div class="series-hero-content">
        <p class="series-eyebrow">SERIE</p>
        <h1>${esc(meta?.title || title)}</h1>
        ${metaLine ? `<div class="series-meta">${metaLine}</div>` : ""}
        ${overview ? `<p class="series-overview">${esc(overview)}</p>` : `<p class="series-overview">${episodes.length} capítulos disponibles para reproducir.</p>`}
        <p class="series-episode-count">${seasons.length} ${seasons.length === 1 ? "temporada" : "temporadas"} · ${episodes.length} capítulos disponibles</p>
      </div>
      ${meta?.poster_url ? `<img class="series-hero-poster" src="${esc(meta.poster_url)}" alt="Póster de ${esc(meta.title || title)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}
    </div>
    <div class="series-episodes-section">
      <h2>Capítulos</h2>
      <nav class="season-chips" aria-label="Temporadas">
        <button type="button" class="chip" data-focus data-season="all" aria-pressed="${selectedSeason === "all"}">Todos</button>
        ${seasons.map(season => `<button type="button" class="chip" data-focus data-season="${season}" aria-pressed="${selectedSeason === String(season)}">Temporada ${season}</button>`).join("")}
        ${episodes.some(episode => episode.season == null)
          ? `<button type="button" class="chip" data-focus data-season="none" aria-pressed="${selectedSeason === "none"}">Sin temporada</button>`
          : ""}
      </nav>
      <div class="episode-list">${renderedEpisodes.map(episode => `<div class="card-wrap episode-wrap">
        <button type="button" class="episode-card" data-focus data-id="${esc(episode.id)}" aria-label="${esc(episode.episode_title || episode.name)}">
          <span class="episode-number">${esc(episode.season != null && episode.episode != null ? `T${episode.season} · E${episode.episode}` : "Capítulo")}</span>
          <span class="name">${esc(episode.episode_title || episode.name)}</span>
          <span class="episode-play-hint" aria-hidden="true">${PLAY_ICON}<span>Reproducir</span></span>
        </button>
        ${favButton(episode.id, favs)}
      </div>`).join("")}</div>
      ${selectedEpisodes.length > renderedEpisodes.length ? `<div class="load-more"><button type="button" class="btn primary" data-focus data-load-more>Mostrar más capítulos (${Math.min(visibleLimit, selectedEpisodes.length - renderedEpisodes.length)} de ${selectedEpisodes.length - renderedEpisodes.length})</button></div>` : ""}
    </div>
    ${meta?.available ? '<p class="series-credit">Datos e imágenes de <a href="https://www.themoviedb.org/" target="_blank" rel="noopener noreferrer">TMDB</a>.</p>' : ""}
  </section>`;
}
