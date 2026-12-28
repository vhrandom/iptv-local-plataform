import { esc, backdropUrl, tileHue, initialsOf } from "./ChannelGrid.js?v=53";

const ICONS = {
  close: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  play: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m8 5 12 7-12 7z" fill="currentColor" stroke="none"/></svg>',
  star: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9z"/></svg>',
};

export function formatRuntime(minutes) {
  const total = Math.round(Number(minutes) || 0);
  if (total <= 0) return "";
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (!hours) return `${rest} min`;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

function actionsMarkup(channel, favs, includeFavorite = true) {
  const favorite = !!favs?.has(channel.id);
  return `<div class="info-actions">
    <button type="button" class="btn primary info-play-btn" data-focus data-info-play>${ICONS.play}<span>Ver ahora</span></button>
    ${includeFavorite ? `<button type="button" class="btn info-fav-btn" data-focus data-info-fav aria-pressed="${favorite}" aria-label="${favorite ? "Quitar de mi lista" : "Añadir a mi lista"}">${ICONS.star}<span data-fav-label>${favorite ? "En mi lista" : "Mi lista"}</span></button>` : ""}
  </div>`;
}

export function renderMovieLoading(channel, favs) {
  const hue = tileHue(channel.name);
  return `<div class="info-panel info-loading">
    <button type="button" class="info-close" data-focus data-dialog-close aria-label="Cerrar ficha">${ICONS.close}</button>
    <div class="info-backdrop-sk skeleton" style="--h:${hue}" aria-hidden="true"></div>
    <div class="info-body">
      <div class="info-top">
        <div class="info-poster skeleton" style="--h:${hue}" aria-hidden="true"></div>
        <div class="info-summary">
          <h2 id="infoTitle" class="sr-only">${esc(channel.name)}</h2>
          <div class="skeleton sk-info-title" aria-hidden="true"></div>
          <div class="skeleton sk-info-meta" aria-hidden="true"></div>
          <div class="skeleton sk-line" aria-hidden="true"></div>
          <div class="skeleton sk-line" aria-hidden="true"></div>
          <div class="skeleton sk-line short" aria-hidden="true"></div>
          ${actionsMarkup(channel, favs, true)}
        </div>
      </div>
    </div>
  </div>`;
}

export function renderMovieInfo(channel, data, favs) {
  const available = data?.available === true;
  const title = data?.title || channel.name || "Película";
  const originalTitle = data?.original_title && data.original_title !== title ? data.original_title : "";
  const poster = data?.poster_url || channel.logo || "";
  const backdrop = data?.backdrop_url ? backdropUrl(data.backdrop_url) : "";
  const hue = tileHue(title);

  const meta = [];
  if (data?.year) meta.push(`<span>${esc(data.year)}</span>`);
  if (data?.runtime) meta.push(`<span>${esc(formatRuntime(data.runtime))}</span>`);
  if (Number(data?.rating) > 0) {
    const votes = Number(data?.vote_count) > 0
      ? `<span class="info-votes">(${esc(data.vote_count)} votos)</span>`
      : "";
    meta.push(`<span class="info-rating">★ ${esc(Number(data.rating).toFixed(1))}</span>${votes}`);
  }
  const genres = Array.isArray(data?.genres) ? data.genres.filter(Boolean) : [];
  if (genres.length) meta.push(`<span class="info-genres">${esc(genres.join(" · "))}</span>`);
  if (!available && channel.group) meta.push(`<span class="info-genres">${esc(channel.group)}</span>`);

  const overview = String(data?.overview || "").trim();
  const directors = Array.isArray(data?.directors) ? data.directors.filter(Boolean) : [];
  const cast = Array.isArray(data?.cast)
    ? data.cast.filter(person => person?.name && person?.id).slice(0, 12)
    : [];

  let infoBlock;
  if (available) {
    infoBlock = `<p class="info-overview">${esc(overview || "Sin sinopsis disponible en TMDB.")}</p>
      ${directors.length ? `<p class="info-extra"><b>Dirección:</b> ${esc(directors.join(", "))}</p>` : ""}`;
  } else {
    infoBlock = `<p class="info-notice" role="status">${esc(data?.message || "No se pudo obtener información de TMDB para esta película.")}</p>`;
  }

  const castBlock = available
    ? `<section class="info-cast" aria-labelledby="castTitle">
        <h3 id="castTitle">Reparto</h3>
        ${cast.length
          ? `<div class="cast-grid">${cast.map(person => `<button type="button" class="cast-card" data-focus data-person-id="${esc(person.id)}" data-person-name="${esc(person.name)}" data-person-photo="${esc(person.profile_url || "")}" aria-label="Ver títulos de ${esc(person.name)}">
              <span class="cast-photo">
                <span aria-hidden="true">${esc(initialsOf(person.name, 2))}</span>
                ${person.profile_url ? `<img src="${esc(person.profile_url)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}
              </span>
              <strong>${esc(person.name)}</strong>
              ${person.character ? `<small>${esc(person.character)}</small>` : ""}
            </button>`).join("")}</div>`
          : '<p class="info-extra">No hay datos de reparto disponibles.</p>'}
      </section>`
    : "";

  return `<div class="info-panel" style="--h:${hue}">
    <button type="button" class="info-close" data-focus data-dialog-close aria-label="Cerrar ficha">${ICONS.close}</button>
    <div class="info-backdrop${backdrop ? " has-image" : ""}" aria-hidden="true">
      ${backdrop ? `<img src="${esc(backdrop)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}
    </div>
    <div class="info-body">
      <div class="info-top">
        <div class="info-poster">
          <span class="info-poster-fallback" aria-hidden="true">${esc(initialsOf(title))}</span>
          ${poster ? `<img src="${esc(poster)}" alt="Póster de ${esc(title)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}
        </div>
        <div class="info-summary">
          <div class="info-title-row">
            <h2 id="infoTitle">${esc(title)}</h2>
            <span class="info-kind">PELÍCULA</span>
          </div>
          ${originalTitle ? `<p class="info-original">${esc(originalTitle)}</p>` : ""}
          ${data?.tagline ? `<p class="info-tagline">${esc(data.tagline)}</p>` : ""}
          ${meta.length ? `<div class="info-meta">${meta.join("")}</div>` : ""}
          ${infoBlock}
          ${actionsMarkup(channel, favs)}
        </div>
      </div>
      ${castBlock}
      ${available ? '<p class="info-credit">Datos e imágenes de <a href="https://www.themoviedb.org/" target="_blank" rel="noopener noreferrer">TMDB</a>.</p>' : ""}
    </div>
  </div>`;
}

export function updateMovieFavoriteButton(root, channel, favs) {
  const button = root?.querySelector("[data-info-fav]");
  if (!button || !channel) return;
  const favorite = !!favs?.has(channel.id);
  button.setAttribute("aria-pressed", String(favorite));
  button.setAttribute("aria-label", favorite ? "Quitar de mi lista" : "Añadir a mi lista");
  const label = button.querySelector("[data-fav-label]");
  if (label) label.textContent = favorite ? "En mi lista" : "Mi lista";
}
