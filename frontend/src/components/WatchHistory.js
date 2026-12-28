import { esc, tileHue, initialsOf } from "./ChannelGrid.js?v=50";

const PLAY_ICON = '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m8 5 12 7-12 7z" fill="currentColor" stroke="none"/></svg>';

function formatTime(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  return hours
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`
    : `${minutes}:${String(rest).padStart(2, "0")}`;
}

export function WatchHistory(entries = [], channels = [], hasChannel = null) {
  const channelMap = hasChannel ? null : new Map(channels.map(channel => [channel.id, channel]));
  const exists = id => hasChannel ? hasChannel(id) : channelMap.has(id);
  const items = [...entries]
    .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0))
    .slice(0, 100);

  const head = `<header class="page-head"><h1>Historial</h1><p>Continúa desde donde lo dejaste.</p></header>`;
  if (!items.length) {
    return `<section class="history-page">
      ${head}
      <div class="empty">Todavía no hay reproducciones guardadas. Lo que reproduzcas aparecerá aquí con el punto donde lo dejaste.</div>
    </section>`;
  }

  return `<section class="history-page">
    ${head}
    <div class="watch-history-list">${items.map(item => {
      const available = exists(item.id);
      const title = item.type === "series" ? (item.series || item.title) : item.title;
      const subtitle = item.type === "series"
        ? [item.season != null ? `Temporada ${item.season}` : "", item.episode != null ? `Capítulo ${item.episode}` : "", item.episodeTitle || ""]
          .filter(Boolean).join(" · ")
        : (item.genre || "Película");
      const duration = Number(item.duration) || 0;
      const position = Number(item.position) || 0;
      const progress = item.completed ? 100 : (duration > 0 ? Math.max(0, Math.min(100, position * 100 / duration)) : 0);
      const status = item.completed
        ? "Visto"
        : `Visto hasta ${formatTime(position)}${duration > 0 ? ` de ${formatTime(duration)}` : ""}`;
      const hue = tileHue(title || item.id);
      return `<article class="watch-history-item">
        <div class="history-artwork" style="--h:${hue}">
          ${item.logo ? `<img src="${esc(item.logo)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onload="this.parentElement.classList.add('has-image')" onerror="this.remove()">` : ""}
          <span aria-hidden="true">${esc(initialsOf(title || "TV"))}</span>
        </div>
        <div class="history-info">
          <h2>${esc(title || "Contenido")}</h2>
          ${subtitle ? `<p class="history-subtitle">${esc(subtitle)}</p>` : ""}
          <p class="history-progress-text">${esc(status)}</p>
          <div class="history-progress" role="progressbar" aria-label="Progreso visto" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(progress)}"><span style="width:${progress}%"></span></div>
          ${available
            ? `<button type="button" class="btn primary history-play" data-focus data-id="${esc(item.id)}" data-history-play>${PLAY_ICON}<span>${item.completed ? "Ver de nuevo" : "Continuar"}</span></button>`
            : '<span class="history-unavailable">Ya no está en la lista actual.</span>'}
        </div>
      </article>`;
    }).join("")}</div>
  </section>`;
}
