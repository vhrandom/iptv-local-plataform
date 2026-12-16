import { esc, favButton } from "./ChannelGrid.js?v=6";

const compareEpisodes = (a, b) =>
  (a.season ?? Number.MAX_SAFE_INTEGER) - (b.season ?? Number.MAX_SAFE_INTEGER) ||
  (a.episode ?? Number.MAX_SAFE_INTEGER) - (b.episode ?? Number.MAX_SAFE_INTEGER) ||
  a.name.localeCompare(b.name, "es");

export function SeriesBrowser(channels, { selectedSeries, selectedSeason = "all", favs = new Set() } = {}) {
  const seriesMap = new Map();
  for (const channel of channels) {
    const title = channel.series || channel.name || "Serie sin título";
    if (!seriesMap.has(title)) seriesMap.set(title, []);
    seriesMap.get(title).push(channel);
  }

  const seriesEntries = [...seriesMap.entries()]
    .map(([title, episodes]) => [title, episodes.sort(compareEpisodes)])
    .sort(([a], [b]) => a.localeCompare(b, "es"));

  if (!seriesEntries.length) {
    return '<div class="empty">No hay series para mostrar.</div>';
  }

  const current = seriesEntries.find(([title]) => title === selectedSeries);
  if (!current) {
    return `<section class="series-browser">
      <h1>Series</h1>
      <div class="series-list">${seriesEntries.map(([title, episodes]) => {
        const seasons = new Set(episodes.map(episode => episode.season).filter(value => value != null));
        return `<button type="button" class="series-card" data-focus data-series="${esc(title)}">
          <span class="name">${esc(title)}</span>
          <span class="now">${seasons.size} temporadas · ${episodes.length} capítulos</span>
        </button>`;
      }).join("")}</div>
    </section>`;
  }

  const [title, episodes] = current;
  const seasons = [...new Set(episodes.map(episode => episode.season).filter(value => value != null))]
    .sort((a, b) => a - b);
  const selectedEpisodes = selectedSeason === "all"
    ? episodes
    : episodes.filter(episode => String(episode.season ?? "none") === selectedSeason);

  return `<section class="series-browser">
    <button type="button" class="chip series-back" data-focus data-series-back>‹ Todas las series</button>
    <h1>${esc(title)}</h1>
    <nav class="season-chips" aria-label="Temporadas">
      <button type="button" class="chip" data-focus data-season="all" aria-pressed="${selectedSeason === "all"}">Todos los capítulos</button>
      ${seasons.map(season => `<button type="button" class="chip" data-focus data-season="${season}" aria-pressed="${selectedSeason === String(season)}">Temporada ${season}</button>`).join("")}
      ${episodes.some(episode => episode.season == null)
        ? `<button type="button" class="chip" data-focus data-season="none" aria-pressed="${selectedSeason === "none"}">Sin temporada</button>`
        : ""}
    </nav>
    <div class="episode-list">${selectedEpisodes.map(episode => `<div class="card-wrap">
      <button type="button" class="episode-card" data-focus data-id="${esc(episode.id)}">
        <span class="episode-number">${esc(episode.season != null && episode.episode != null ? `T${episode.season} · E${episode.episode}` : "Capítulo")}</span>
        <span class="name">${esc(episode.episode_title || episode.name)}</span>
      </button>
      ${favButton(episode.id, favs)}
    </div>`).join("")}</div>
  </section>`;
}
