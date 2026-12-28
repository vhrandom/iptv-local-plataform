import { esc, PosterCard, LiveCard, posterGridUrl, backdropUrl, tileHue, initialsOf } from "./ChannelGrid.js?v=52";

const ROW_SIZE = 14;
const HERO_ICONS = {
  play: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 4 13 8-13 8z" fill="currentColor" stroke="none"/></svg>',
  info: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>',
};
let cachedHomeCatalog = null;

function getHomeCatalogData(channels, seriesIndex) {
  const seriesCount = seriesIndex?.size || 0;
  if (
    cachedHomeCatalog
    && cachedHomeCatalog.channels === channels
    && cachedHomeCatalog.seriesIndex === seriesIndex
    && cachedHomeCatalog.seriesCount === seriesCount
  ) {
    return cachedHomeCatalog;
  }

  const vod = [];
  const live = [];
  const groupCounts = new Map();
  for (const channel of channels) {
    if (channel.type === "vod") {
      vod.push(channel);
      const group = channel.group || "Sin categoría";
      groupCounts.set(group, (groupCounts.get(group) || 0) + 1);
    } else if (channel.type !== "series") {
      live.push(channel);
    }
  }
  const seriesEntries = [...seriesIndex.values()]
    .sort((a, b) => a.title.localeCompare(b.title, "es"));
  const categoryCandidates = [...groupCounts.entries()]
    .filter(([group, count]) => count >= 15 && !/\bcam\b/i.test(cleanGroup(group)))
    .sort((a, b) => b[1] - a[1]);

  // En Inicio se destaca la categoría de estrenos más reciente (VOD ESTRENOS
  // 2026) y, como segunda fila, la categoría VOD más numerosa que no sea
  // "Castellano" ni otra tanda de estrenos.
  const estrenosYear = group => Number(cleanGroup(group).match(/\bvod\s+estrenos\s+(\d{4})\b/i)?.[1] || 0);
  const estrenos = categoryCandidates
    .filter(([group]) => estrenosYear(group) > 0)
    .sort((a, b) => estrenosYear(b[0]) - estrenosYear(a[0]))[0];
  const categoryGroups = [];
  if (estrenos) categoryGroups.push(estrenos[0]);
  const skipCategory = group => /\b(castellano|adultos|xxx)\b/i.test(cleanGroup(group));
  for (const [group] of categoryCandidates) {
    if (categoryGroups.length >= 2) break;
    if (categoryGroups.includes(group)) continue;
    if (estrenosYear(group) > 0 || skipCategory(group)) continue;
    categoryGroups.push(group);
  }
  if (categoryGroups.length < 2) {
    for (const [group] of categoryCandidates) {
      if (categoryGroups.length >= 2) break;
      if (!categoryGroups.includes(group)) categoryGroups.push(group);
    }
  }
  const categoryItems = new Map();
  for (const group of categoryGroups) categoryItems.set(group, []);
  for (const channel of vod) {
    const group = channel.group || "Sin categoría";
    const list = categoryItems.get(group);
    if (list && list.length < ROW_SIZE) list.push(channel);
  }

  cachedHomeCatalog = {
    channels,
    seriesIndex,
    seriesCount,
    vod,
    live,
    seriesEntries,
    groupCounts,
    categoryGroups,
    categoryItems,
  };
  return cachedHomeCatalog;
}

function cleanGroup(value) {
  return String(value || "").replace(/[→←]/g, " ").replace(/\s+/g, " ").trim() || "Sin categoría";
}

function formatTime(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  return hours
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`
    : `${minutes}:${String(rest).padStart(2, "0")}`;
}

function historyCard(item) {
  const title = item.type === "series" ? (item.series || item.title) : item.title;
  const subtitle = item.type === "series"
    ? [item.season != null ? `T${item.season}` : "", item.episode != null ? `E${item.episode}` : "", item.episodeTitle || ""]
      .filter(Boolean).join(" · ")
    : (item.genre || "Película");
  const duration = Number(item.duration) || 0;
  const position = Number(item.position) || 0;
  const progress = item.completed ? 100 : (duration > 0 ? Math.max(0, Math.min(100, position * 100 / duration)) : 0);
  const status = item.completed ? "Visto" : `Hasta ${formatTime(position)}${duration > 0 ? ` de ${formatTime(duration)}` : ""}`;
  const image = posterGridUrl(item.logo);
  const isLogo = !!item.logo && !/image\.tmdb\.org\/t\/p\//.test(item.logo);
  const hue = tileHue(title || item.id);
  return `<div class="poster-card-wrap home-history-wrap">
    <button type="button" class="poster-card home-history-card" data-focus data-id="${esc(item.id)}" data-history-play aria-label="Continuar ${esc(title || "contenido")}">
      <span class="poster-artwork${isLogo ? " logo-fallback" : ""}" style="--h:${hue}">
        ${image ? `<img src="${esc(image)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onload="this.parentElement.classList.add('has-image')" onerror="this.remove();this.parentElement.classList.remove('has-image')">` : ""}
        <span class="poster-artwork-fallback" aria-hidden="true"><b>${esc(initialsOf(title || "TV"))}</b><em>${item.type === "series" ? "Serie" : "Película"}</em></span>
        <span class="home-history-progress" aria-hidden="true"><i style="width:${progress}%"></i></span>
      </span>
      <span class="poster-card-info">
        <span class="poster-title">${esc(title || "Contenido")}</span>
        <span class="poster-caption">${esc(subtitle || status)}</span>
        <span class="poster-rating">${esc(status)}</span>
      </span>
    </button>
  </div>`;
}

function movieCard(channel, movieMetadata) {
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
}

function seriesCard(title, entry, seriesMetadata) {
  const meta = seriesMetadata.get(title);
  const episodes = entry.episodes || [];
  const count = entry.episodeCount ?? episodes.length;
  const seasons = entry.seasons?.length
    || new Set(episodes.map(episode => episode.season).filter(value => value != null)).size;
  const logo = entry.logo || episodes.find(episode => episode.logo)?.logo || "";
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
}

function mediaRow(title, count, action, cards, { landscape = false } = {}) {
  const key = `${action?.view || "row"}:${action?.group || ""}:${title}`;
  const more = action
    ? `<button type="button" class="row-more-card${landscape ? " is-landscape" : ""}" data-focus data-home-more="${esc(action.view)}"${action.group ? ` data-home-group="${esc(action.group)}"` : ""} aria-label="${esc(action.label || "Ver todo")} ${esc(title)}">
        <span class="row-more-art"><span class="row-more-icon" aria-hidden="true">→</span></span>
        <span class="row-more-label"><strong>${esc(action.label || "Ver todo")}</strong><small>${count ? `${count} ${count === 1 ? "título" : "títulos"}` : ""}</small></span>
      </button>`
    : "";
  return `<section class="media-row" data-row-key="${esc(key)}">
    <div class="media-row-head">
      <h2>${esc(title)}${count ? `<span>${count}</span>` : ""}</h2>
    </div>
    <div class="media-row-track-wrap">
      <div class="media-row-track">${cards}${more}</div>
      <span class="row-fade row-fade-start" aria-hidden="true"></span>
      <span class="row-fade row-fade-end" aria-hidden="true"></span>
    </div>
  </section>`;
}

// ---------------------------------------------------------------- Héroe

function movieHero(channel, movieMetadata) {
  const meta = movieMetadata.get(channel.id);
  const pending = meta === undefined;
  const available = meta?.available === true;
  const logo = posterGridUrl(channel.logo || "");
  return {
    key: channel.id,
    type: "movie",
    pending,
    eyebrow: "PELÍCULA",
    title: pending ? "" : (meta?.title || channel.name),
    meta: pending ? [] : [
      meta?.year,
      Number(meta?.rating) > 0 ? `★ ${Number(meta.rating).toFixed(1)}` : "",
      available ? (meta?.genres?.slice(0, 2).join(" · ") || channel.group || "") : (channel.group || ""),
    ].filter(Boolean),
    overview: available ? String(meta?.overview || "").trim() : "",
    backdrop: pending ? "" : backdropUrl(meta?.backdrop_url || meta?.poster_url || channel.logo || ""),
    isPosterOnly: pending || !available || !meta?.backdrop_url,
    playId: channel.id,
    infoType: "vod",
    infoValue: channel.id,
  };
}

function seriesHero(entry, seriesMetadata) {
  const title = entry.title;
  const meta = seriesMetadata.get(title);
  const pending = meta === undefined;
  const available = meta?.available === true;
  const episodes = entry.episodes || [];
  const seasons = entry.seasons?.length
    || new Set(episodes.map(episode => episode.season).filter(value => value != null)).size;
  const logo = entry.logo || episodes.find(episode => episode.logo)?.logo || "";
  return {
    key: title,
    type: "series",
    pending,
    eyebrow: "SERIE",
    title: pending ? "" : (meta?.title || title),
    meta: pending ? [] : [
      meta?.year,
      Number(meta?.rating) > 0 ? `★ ${Number(meta.rating).toFixed(1)}` : "",
      `${seasons || 1} ${(seasons || 1) === 1 ? "temporada" : "temporadas"}`,
    ].filter(Boolean),
    overview: available ? String(meta?.overview || "").trim() : "",
    backdrop: pending ? "" : backdropUrl(meta?.backdrop_url || meta?.poster_url || logo),
    isPosterOnly: pending || !available || !meta?.backdrop_url,
    playId: entry.searchChannel?.id || episodes[0]?.id || "",
    infoType: "series",
    infoValue: title,
  };
}

function historyHero(item, movieMetadata, seriesMetadata) {
  if (item.type === "series") {
    const title = item.series || item.title || "Serie";
    const meta = seriesMetadata.get(title);
    const pending = meta === undefined;
    const available = meta?.available === true;
    return {
      key: title,
      type: "series",
      pending,
      eyebrow: "CONTINUAR VIENDO",
      title: pending ? "" : (meta?.title || title),
      meta: pending ? [] : [
        item.season != null ? `T${item.season}${item.episode != null ? ` · E${item.episode}` : ""}` : "",
        Number(meta?.rating) > 0 ? `★ ${Number(meta.rating).toFixed(1)}` : "",
        `Hasta ${formatTime(item.position)}`,
      ].filter(Boolean),
      overview: available ? String(meta?.overview || "").trim() : "",
      backdrop: pending ? "" : backdropUrl(meta?.backdrop_url || meta?.poster_url || posterGridUrl(item.logo || "")),
      isPosterOnly: pending || !available || !meta?.backdrop_url,
      playId: item.id,
      infoType: "series",
      infoValue: title,
    };
  }
  const meta = movieMetadata.get(item.id);
  const pending = meta === undefined;
  const available = meta?.available === true;
  return {
    key: item.id,
    type: "movie",
    pending,
    eyebrow: "CONTINUAR VIENDO",
    title: pending ? "" : (meta?.title || item.title || "Continuar"),
    meta: pending ? [] : [
      meta?.year || item.genre || "",
      Number(meta?.rating) > 0 ? `★ ${Number(meta.rating).toFixed(1)}` : "",
      `Hasta ${formatTime(item.position)}`,
    ].filter(Boolean),
    overview: available ? String(meta?.overview || "").trim() : "",
    backdrop: pending ? "" : backdropUrl(meta?.backdrop_url || meta?.poster_url || posterGridUrl(item.logo || "")),
    isPosterOnly: pending || !available || !meta?.backdrop_url,
    playId: item.id,
    infoType: "vod",
    infoValue: item.id,
  };
}

function liveHero(channel) {
  return {
    key: channel.id,
    type: "live",
    pending: false,
    eyebrow: "EN VIVO",
    title: channel.name,
    meta: [channel.group || "Canal en vivo"],
    overview: "",
    backdrop: channel.logo || "",
    isPosterOnly: true,
    playId: channel.id,
    infoType: "live",
    infoValue: channel.id,
  };
}

function pickHeroItem({ historyItems, vod, seriesEntries, live, movieMetadata, seriesMetadata }) {
  const recent = historyItems.find(item => !item.completed);
  if (recent) return historyHero(recent, movieMetadata, seriesMetadata);
  if (vod.length) return movieHero(vod[0], movieMetadata);
  if (seriesEntries.length) return seriesHero(seriesEntries[0], seriesMetadata);
  if (live.length) return liveHero(live[0]);
  return null;
}

function heroActions(hero) {
  const playLabel = hero.eyebrow === "CONTINUAR VIENDO" ? "Continuar" : "Reproducir";
  const play = hero.playId
    ? `<button type="button" class="btn hero-btn hero-play-btn" data-focus data-id="${esc(hero.playId)}" data-history-play>${HERO_ICONS.play}<span>${playLabel}</span></button>`
    : "";
  const info = hero.infoType !== "live"
    ? `<button type="button" class="btn hero-btn hero-info-btn" data-focus ${hero.infoType === "series" ? `data-series="${esc(hero.infoValue)}"` : `data-id="${esc(hero.infoValue)}"`}>${HERO_ICONS.info}<span>Más información</span></button>`
    : "";
  return play + info;
}

function heroSkeleton(hero) {
  const hue = tileHue(hero.infoValue || hero.key);
  return `<section class="hero-billboard is-loading" data-hero-type="${esc(hero.type)}" data-hero-key="${esc(hero.key)}" data-hero-pending="1" style="--h:${hue}" aria-label="Destacado">
    <div class="hero-shade" aria-hidden="true"></div>
    <div class="hero-content">
      <div class="skeleton sk-eyebrow" aria-hidden="true"></div>
      <div class="skeleton sk-hero-title" aria-hidden="true"></div>
      <div class="skeleton sk-hero-meta" aria-hidden="true"></div>
      <div class="skeleton sk-line" aria-hidden="true"></div>
      <div class="skeleton sk-line short" aria-hidden="true"></div>
      <div class="hero-actions">${heroActions(hero)}</div>
    </div>
  </section>`;
}

function heroMarkup(hero, catalogComplete) {
  if (hero.pending) return heroSkeleton(hero);
  const hue = tileHue(hero.key || hero.infoValue);
  const loading = catalogComplete ? "" : '<span class="hero-loading"><span class="loading-spinner" aria-hidden="true"></span>Cargando catálogo…</span>';
  const metaHtml = hero.meta.length || loading
    ? `<div class="hero-meta">${hero.meta.map(value => `<span>${esc(value)}</span>`).join("")}${loading}</div>`
    : "";
  return `<section class="hero-billboard${hero.isPosterOnly ? " is-poster" : ""}" data-hero-type="${esc(hero.type)}" data-hero-key="${esc(hero.key)}" style="--h:${hue}" aria-label="Destacado">
    ${hero.backdrop ? `<img class="hero-backdrop" src="${esc(hero.backdrop)}" alt="" loading="eager" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}
    <div class="hero-shade" aria-hidden="true"></div>
    <div class="hero-content">
      <p class="hero-eyebrow"><span class="hero-dot" aria-hidden="true"></span>${esc(hero.eyebrow)}</p>
      <h1 class="hero-title">${esc(hero.title)}</h1>
      ${metaHtml}
      ${hero.overview ? `<p class="hero-overview">${esc(hero.overview)}</p>` : ""}
      <div class="hero-actions">${heroActions(hero)}</div>
    </div>
  </section>`;
}

function homeSkeletonRows() {
  const cards = '<div class="skeleton sk-card" aria-hidden="true"></div>'.repeat(7);
  return `<div class="home-skeleton-rows" aria-hidden="true">
    <div class="home-skeleton-row"><div class="skeleton sk-row-title"></div><div class="sk-row-cards">${cards}</div></div>
    <div class="home-skeleton-row"><div class="skeleton sk-row-title short"></div><div class="sk-row-cards">${cards}</div></div>
  </div>`;
}

// Recalcula y sustituye solo el héroe cuando llegan sus metadatos.
export function updateHomeHero(root, deps = {}) {
  if (!root) return false;
  const existing = root.querySelector(".hero-billboard");
  if (!existing) return false;
  const {
    channels = [], seriesIndex = new Map(), history = new Map(),
    movieMetadata = new Map(), seriesMetadata = new Map(),
    catalogComplete = true, hasChannel = null,
  } = deps;
  const { vod, live, seriesEntries } = getHomeCatalogData(channels, seriesIndex);
  const channelIds = hasChannel ? null : new Set(channels.map(channel => channel.id));
  const exists = id => hasChannel ? hasChannel(id) : channelIds.has(id);
  const historyItems = [...history.values()]
    .filter(item => item?.id && exists(item.id))
    .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0))
    .slice(0, ROW_SIZE);
  const hero = pickHeroItem({ historyItems, vod, seriesEntries, live, movieMetadata, seriesMetadata });
  if (!hero || hero.pending) return false;
  const holder = document.createElement("div");
  holder.innerHTML = heroMarkup(hero, catalogComplete);
  const next = holder.firstElementChild;
  if (!next) return false;
  if (existing.outerHTML === next.outerHTML) return false;
  existing.replaceWith(next);
  return true;
}

export function Home({
  channels = [], seriesIndex = new Map(), history = new Map(),
  movieMetadata = new Map(), seriesMetadata = new Map(), catalogComplete = true,
  favs = new Set(), hasChannel = null,
} = {}) {
  const {
    vod, live, seriesEntries, groupCounts, categoryGroups, categoryItems,
  } = getHomeCatalogData(channels, seriesIndex);
  const channelIds = hasChannel ? null : new Set(channels.map(channel => channel.id));
  const exists = id => hasChannel ? hasChannel(id) : channelIds.has(id);
  const historyItems = [...history.values()]
    .filter(item => item?.id && exists(item.id))
    .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0))
    .slice(0, ROW_SIZE);

  const favoriteMovies = vod.filter(channel => favs.has(channel.id));
  const favoriteSeries = favs.size
    ? seriesEntries.filter(entry => entry.hasFavorite
      ? entry.hasFavorite(favs)
      : entry.episodes?.some(episode => favs.has(episode.id)))
    : [];
  const favoriteLive = live.filter(channel => favs.has(channel.id));
  const favoriteCards = [
    ...favoriteMovies.slice(0, ROW_SIZE).map(channel => movieCard(channel, movieMetadata)),
    ...favoriteSeries.slice(0, ROW_SIZE).map(entry => seriesCard(entry.title, entry, seriesMetadata)),
    ...favoriteLive.slice(0, ROW_SIZE).map(channel => LiveCard(channel)),
  ].slice(0, ROW_SIZE);
  const favoriteCount = favoriteMovies.length + favoriteSeries.length + favoriteLive.length;

  let rows = "";
  if (historyItems.length) {
    rows += mediaRow("Continuar viendo", historyItems.length, { view: "history", label: "Historial" }, historyItems.map(historyCard).join(""));
  }
  if (favoriteCards.length) {
    rows += mediaRow("Mi lista", favoriteCount, { view: "favs", label: "Ver todo" }, favoriteCards.join(""));
  }
  if (vod.length) {
    rows += mediaRow("Películas", vod.length, { view: "vod" }, vod.slice(0, ROW_SIZE).map(channel => movieCard(channel, movieMetadata)).join(""));
  }
  if (seriesEntries.length) {
    rows += mediaRow("Series", seriesEntries.length, { view: "series" }, seriesEntries.slice(0, ROW_SIZE).map(entry => seriesCard(entry.title, entry, seriesMetadata)).join(""));
  }
  if (live.length) {
    rows += mediaRow("Canales en vivo", live.length, { view: "live" }, live.slice(0, ROW_SIZE).map(channel => LiveCard(channel)).join(""), { landscape: true });
  }
  for (const group of categoryGroups) {
    const items = categoryItems.get(group) || [];
    if (!items.length) continue;
    rows += mediaRow(cleanGroup(group), groupCounts.get(group), { view: "vod", group, label: "Ver categoría" }, items.map(channel => movieCard(channel, movieMetadata)).join(""));
  }

  const hero = pickHeroItem({ historyItems, vod, seriesEntries, live, movieMetadata, seriesMetadata });
  const loading = catalogComplete ? "" : '<p class="home-loading" role="status"><span class="loading-spinner" aria-hidden="true"></span>Cargando el resto del catálogo…</p>';
  if (!rows) {
    return `<section class="home-page">
      ${hero ? heroMarkup(hero, catalogComplete) : ""}
      ${catalogComplete
        ? '<header class="page-head home-head"><h1>Tu catálogo</h1><p>No hay contenido disponible.</p></header>'
        : `${homeSkeletonRows()}<p class="sr-only" role="status">Cargando el resto del catálogo…</p>`}
    </section>`;
  }

  return `<section class="home-page">
    ${hero ? heroMarkup(hero, catalogComplete) : ''}
    <div class="home-rows">${rows}${loading}</div>
  </section>`;
}
