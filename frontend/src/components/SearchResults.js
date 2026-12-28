import { esc, PosterCard, LiveCard, tileHue, initialsOf } from "./ChannelGrid.js?v=53";

function PersonSearchCard(person) {
  const known = Array.isArray(person.known_for) && person.known_for.length
    ? person.known_for.slice(0, 2).join(" · ")
    : (person.known_for_department || "");
  const photo = person.profile_url
    ? `<img src="${esc(person.profile_url)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()">`
    : "";
  return `<button type="button" class="person-card" data-focus data-person-id="${esc(person.id)}" data-person-name="${esc(person.name)}" data-person-photo="${esc(person.profile_url || "")}" aria-label="Ver películas y series de ${esc(person.name)}">
    <span class="person-photo" style="--h:${tileHue(person.name)}">
      <span class="person-photo-fallback" aria-hidden="true">${esc(initialsOf(person.name))}</span>
      ${photo}
    </span>
    <span class="person-info">
      <strong>${esc(person.name)}</strong>
      ${known ? `<small>${esc(known)}</small>` : ""}
    </span>
  </button>`;
}

export function SearchResults(channels, {
  q = "", movieMetadata = new Map(), seriesMetadata = new Map(),
  seriesIndex = new Map(), visibleLimit = 100, compact = false, persons = [],
} = {}) {
  const actors = Array.isArray(persons)
    ? persons.filter(person => person?.id && person?.name)
    : [];

  if (!channels.length && !actors.length) {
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
        <span>para “${esc(q)}” en el catálogo</span>
      </div>`
    : `<header class="page-head search-head">
    <h1>Resultados para “${esc(q)}”</h1>
    <p>${channels.length} ${channels.length === 1 ? "coincidencia" : "coincidencias"} en películas, series y canales.</p>
  </header>`;

  if (actors.length) {
    html += section("Actores", actors.length, `<div class="person-grid">${actors.map(PersonSearchCard).join("")}</div>`);
  }

  if (!channels.length) {
    html += `<div class="empty search-empty-inline">
      <p>Sin coincidencias en tu catálogo local.</p>
      <p class="t">Elige un actor para ver sus películas y series disponibles.</p>
      <button type="button" class="btn" data-focus data-search-clear>Borrar búsqueda</button>
    </div>`;
    return html;
  }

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
