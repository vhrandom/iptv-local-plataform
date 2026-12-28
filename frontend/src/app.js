import { api, getBase, setBase, needsServer } from "./services/api.js?v=53";
import { ChannelGrid, esc, posterGridUrl } from "./components/ChannelGrid.js?v=53";
import { Home, updateHomeHero } from "./components/Home.js?v=53";
import { SearchResults } from "./components/SearchResults.js?v=53";
import { SeriesBrowser } from "./components/SeriesBrowser.js?v=53";
import { WatchHistory } from "./components/WatchHistory.js?v=53";
import { MediaPlayer } from "./components/MediaPlayer.js?v=53";
import { RemoteFocus } from "./components/RemoteFocus.js?v=53";
import { renderMovieInfo, renderMovieLoading, updateMovieFavoriteButton } from "./components/MovieInfo.js?v=53";
import { PersonView } from "./components/PersonView.js?v=53";
import { renderUpdateDialog, formatBytes } from "./components/UpdateDialog.js?v=53";
import { buildSearchIndex, createSearchMatcher, searchDedupeKey, isLowQuality } from "./services/search.js?v=53";
import { createSeriesStore } from "./services/seriesStore.js?v=53";

const HISTORY_KEY = "iptv_watch_history_v1";
const RECENT_SEARCH_KEY = "iptv_recent_searches_v1";

function loadWatchHistory() {
  try {
    const items = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
    return new Map(Array.isArray(items) ? items.filter(item => item?.id).map(item => [item.id, item]) : []);
  } catch {
    return new Map();
  }
}

function loadRecentSearches() {
  try {
    const items = JSON.parse(localStorage.getItem(RECENT_SEARCH_KEY) || "[]");
    return Array.isArray(items)
      ? items.filter(item => typeof item === "string" && item.trim()).slice(0, 6)
      : [];
  } catch {
    return [];
  }
}

const seriesStore = createSeriesStore();

const isLowRamDevice = (navigator.deviceMemory || 4) <= 2 || !!window.Capacitor?.isNativePlatform?.();
const MAX_METADATA_CACHE = isLowRamDevice ? 200 : 400;
const METADATA_CONCURRENCY = isLowRamDevice ? 2 : 3;

function setBoundedMeta(map, key, value) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  if (map.size > MAX_METADATA_CACHE) map.delete(map.keys().next().value);
}

const S = {
  channels: [], channelMap: new Map(), favs: new Set(), view: "home", group: "Todos", q: "",
  searchOpen: false, searchReturnSelector: null, lastFocusSelector: null, infoReturnSelector: null,
  searchExpanded: [], searchExpandedQuery: "", searchTyping: false,
  seriesIndex: seriesStore.entries, catalogComplete: false,
  playing: null, lastFocus: null, selectedSeries: null, selectedSeason: "all",
  seriesMetadata: new Map(), seriesMetadataPending: new Set(),
  movieMetadata: new Map(), movieMetadataPending: new Set(),
  history: loadWatchHistory(),
  infoChannel: null, refreshing: false,
  person: null, personReturn: null,
  fromHome: false, homeEntry: null,
  seriesReturnView: null, seriesReturnSelector: null,
  pageSize: isLowRamDevice ? 40 : 60,
  visibleLimit: isLowRamDevice ? 40 : 60,
};
const TABS = [["home", "Inicio"], ["live", "En vivo"], ["vod", "Películas"], ["series", "Series"]];
const TOP_LINKS = [["favs", "Mi lista", "favorite"], ["history", "Historial", "history"]];
const ICONS = {
  search: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>',
  refresh: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg>',
  settings: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h10m4 0h2M4 17h2m4 0h10M14 4v6M8 14v6"/></svg>',
  help: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 9a2.5 2.5 0 1 1 4.3 1.7c-.9.8-1.8 1.2-1.8 2.8M12 17.5h.01"/></svg>',
  update: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v11m0 0 4-4m-4 4-4-4M5 19h14"/></svg>',
  favorite: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9z"/></svg>',
  history: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 12a8.5 8.5 0 1 0 2.5-6L3 9"/><path d="M3 4v5h5M12 8v4l3 2"/></svg>',
};

const $app = document.getElementById("app");
const $player = document.getElementById("player");
const $setup = document.getElementById("setup");
const $help = document.getElementById("help");
const $info = document.getElementById("infoDialog");
const $update = document.getElementById("updateDialog");
const $search = document.getElementById("searchPanel");
const $searchInput = document.getElementById("searchPanelInput");
const $searchResults = document.getElementById("searchPanelResults");
let recentSearches = loadRecentSearches();
const nativeUpdater = window.Capacitor?.Plugins?.AppUpdater;
const isNativeApp = !!window.Capacitor?.isNativePlatform?.();
const updateState = {
  status: "idle", current: null, remote: null, canInstall: true,
  percent: 0, received: 0, total: 0, error: "", busy: false,
};
let searchTimer = null, expandTimer = null, searchTypingTimer = null, statusTimer = null, infoRequestId = 0;
let personRequestId = 0;
let searchRequestId = 0;
const searchCache = new Map();
let catalogReady = Promise.resolve();
let catalogLoadId = 0;
let searchIndexGeneration = 0;
let catalogObserver = null;
const catalogMetadataQueue = [];
const catalogMetadataPromises = new Map();
const catalogMetadataItems = new Map();
let catalogMetadataActive = 0;
let searchIndexPaused = false;
let historyPersistTimer = null;

// Precarga de la siguiente fila de Inicio: los metadatos y pósters se piden
// con prioridad baja para no competir con las tarjetas visibles y se limitan
// según la memoria del dispositivo (Chromecast/TV de 2 GB).
const prefetchedHomeRows = new Set();
const posterPreloadCache = new Map();
const HOME_PREFETCH_METADATA_LIMIT = isLowRamDevice ? 4 : 8;
const POSTER_PRELOAD_LIMIT = isLowRamDevice ? 6 : 12;
let homePrefetchTimer = null;

function seriesSearchIndex(entry) {
  if (!entry._search) {
    entry._search = buildSearchIndex({
      name: entry.title,
      series: "",
      episode_title: seriesStore.searchText(entry),
      group: "Series",
    });
  }
  return entry._search;
}

// Construye el índice de búsqueda por trozos durante tiempo libre para no
// bloquear el primer pintado. Se pausa mientras hay reproducción activa.
function scheduleSearchIndex() {
  const generation = ++searchIndexGeneration;
  const channels = S.channels;
  const seriesEntries = [...S.seriesIndex.values()];
  let channelCursor = 0;
  let seriesCursor = 0;
  const step = () => {
    if (generation !== searchIndexGeneration) return;
    if (S.playing || document.hidden) { searchIndexPaused = true; return; }
    const started = performance.now();
    while (channelCursor < channels.length && performance.now() - started < 8) {
      const channel = channels[channelCursor++];
      if (!channel._search) channel._search = buildSearchIndex(channel);
    }
    while (channelCursor >= channels.length && seriesCursor < seriesEntries.length && performance.now() - started < 8) {
      seriesSearchIndex(seriesEntries[seriesCursor++]);
    }
    if (channelCursor >= channels.length && seriesCursor >= seriesEntries.length) return;
    if ("requestIdleCallback" in window) requestIdleCallback(step, { timeout: 800 });
    else setTimeout(step, 24);
  };
  if ("requestIdleCallback" in window) requestIdleCallback(step, { timeout: 1000 });
  else setTimeout(step, 250);
}

function resumeSearchIndex() {
  if (!searchIndexPaused) return;
  searchIndexPaused = false;
  scheduleSearchIndex();
}

function clearSearchCache() {
  searchCache.clear();
}

function findChannelById(id) {
  return S.channelMap.get(id) || seriesStore.findEpisode(id);
}

function channelExists(id) {
  return S.channelMap.has(id) || seriesStore.hasEpisode(id);
}

function setCatalog(channels) {
  S.channels = channels;
  S.channelMap = new Map(channels.map(channel => [channel.id, channel]));
  seriesStore.clear();
  S.seriesIndex = seriesStore.entries;
  clearSearchCache();
}

function addCatalog(channels, seriesPayload) {
  const byId = new Map(S.channels.map(channel => [channel.id, channel]));
  for (const channel of channels) byId.set(channel.id, channel);
  S.channels = [...byId.values()];
  S.channelMap = new Map(S.channels.map(channel => [channel.id, channel]));
  if (seriesPayload !== undefined) seriesStore.load(seriesPayload);
  S.seriesIndex = seriesStore.entries;
  clearSearchCache();
  scheduleSearchIndex();
}

function replaceCatalog(channels, seriesPayload) {
  S.channels = channels;
  S.channelMap = new Map(channels.map(channel => [channel.id, channel]));
  seriesStore.load(seriesPayload);
  S.seriesIndex = seriesStore.entries;
  clearSearchCache();
  scheduleSearchIndex();
}

function replaceFromLegacyCatalog(all) {
  const channels = [];
  const series = [];
  for (const channel of all) {
    if (channel.type === "series") series.push(channel);
    else channels.push(channel);
  }
  replaceCatalog(channels, series);
}

function resetSearchState() {
  clearTimeout(searchTimer);
  clearTimeout(expandTimer);
  clearTimeout(searchTypingTimer);
  searchRequestId++;
  S.q = "";
  S.searchExpanded = [];
  S.searchExpandedQuery = "";
  S.searchTyping = false;
}

function matchesView(c) {
  if (S.view === "home") return true;
  if (S.view === "vod") return c.type === "vod";
  if (S.view === "series") return c.type === "series";
  if (S.view === "favs") return S.favs.has(c.id);
  if (S.view === "history") return false;
  return c.type !== "vod" && c.type !== "series";
}

// Busca en todo el catálogo (películas, series y canales), sin depender de
// la vista activa. Comparte caché con la búsqueda global.
function searchAll(query, expanded = []) {
  const expandedKey = expanded.join("\u0001");
  const cacheKey = `${query}\u0000${expandedKey}`;
  const cached = searchCache.get(cacheKey);
  if (cached) return cached;

  const matcher = createSearchMatcher(query, expanded);
  const scored = [];
  for (const channel of S.channels) {
    if (!channel._search) channel._search = buildSearchIndex(channel);
    const score = matcher(channel._search);
    if (score > 0) {
      scored.push({ channel, score: score - (isLowQuality(channel) ? 40 : 0) });
    }
  }
  for (const entry of S.seriesIndex.values()) {
    const score = matcher(seriesSearchIndex(entry));
    if (score > 0) {
      const channel = entry.searchChannel;
      scored.push({ channel, score: score - (isLowQuality(channel) ? 40 : 0) });
    }
  }
  scored.sort((a, b) => b.score - a.score || a.channel.name.localeCompare(b.channel.name, "es"));

  // La búsqueda es global y sin repetir variantes de la misma película o capítulo.
  const seen = new Set();
  const results = [];
  for (const { channel } of scored) {
    const key = searchDedupeKey(channel, true);
    if (seen.has(key)) continue;
    seen.add(key);
    results.push(channel);
  }
  searchCache.set(cacheKey, results);
  if (searchCache.size > 16) searchCache.delete(searchCache.keys().next().value);
  return results;
}

function baseViewChannels() {
  if (S.person) return [];
  const query = S.q.trim();
  if (!query) return S.view === "home" ? S.channels : S.channels.filter(matchesView);
  const expanded = S.searchExpandedQuery === query ? S.searchExpanded : [];
  return searchAll(query, expanded);
}

function visibleFrom(base) {
  if (S.q.trim() || S.view === "home") return base;
  return base.filter(c => S.view === "series" || S.group === "Todos" || c.group === S.group);
}

function visible() {
  return visibleFrom(baseViewChannels());
}

function groupsFor(base) {
  if (S.q.trim() || S.person || S.view === "home" || S.view === "series" || S.view === "history") return [];
  const groups = [...new Set(base.map(c => c.group).filter(Boolean))];
  // Evita crear cientos de chips y forzar reflows con listas muy grandes.
  return ["Todos", ...groups.slice(0, 80)];
}

function groupsMarkup(groups) {
  return groups.map(g =>
    `<button type="button" class="chip" data-focus data-group="${esc(g)}" aria-pressed="${S.group === g}">${esc(g)}</button>`
  ).join("");
}

function contentMarkup(list) {
  if (S.q.trim()) {
    return SearchResults(list, {
      q: S.q.trim(),
      movieMetadata: S.movieMetadata,
      seriesMetadata: S.seriesMetadata,
      seriesIndex: S.seriesIndex,
      visibleLimit: S.visibleLimit,
    });
  }
  if (S.view === "home") {
    return Home({
      channels: S.channels,
      seriesIndex: S.seriesIndex,
      history: S.history,
      movieMetadata: S.movieMetadata,
      seriesMetadata: S.seriesMetadata,
      catalogComplete: S.catalogComplete,
      favs: S.favs,
      hasChannel: channelExists,
    });
  }
  if (S.view === "series") return SeriesBrowser(list, S);
  if (S.person) {
    return PersonView(S.person, {
      movieMetadata: S.movieMetadata,
      seriesMetadata: S.seriesMetadata,
    });
  }
  if (S.view === "history") return WatchHistory([...S.history.values()], S.channels, channelExists);
  const rendered = list.slice(0, S.visibleLimit);
  const more = list.length > rendered.length
    ? `<div class="load-more"><button type="button" class="btn primary" data-focus data-load-more>Mostrar más (${Math.min(S.pageSize, list.length - rendered.length)} de ${list.length - rendered.length})</button></div>`
    : "";
  return ChannelGrid(rendered, S) + more;
}

function resultCount(list) {
  if (S.person) return S.person.data?.items?.length || 0;
  if (S.q.trim()) return list.length;
  if (S.view === "history") return S.history.size;
  if (S.view === "series") return S.seriesIndex.size;
  return list.length;
}

function updateStatus(count) {
  const el = document.getElementById("live-status");
  if (!el) return;
  const n = count ?? 0;
  el.textContent = `${n} ${n === 1 ? "resultado" : "resultados"}`;
}

function setToast(text) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = text;
  el.hidden = !text;
  clearTimeout(statusTimer);
  if (text) statusTimer = setTimeout(() => { if (el.isConnected) { el.hidden = true; el.textContent = ""; } }, 3000);
}

function writeWatchHistory() {
  const limited = [...S.history.values()]
    .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0))
    .slice(0, 200);
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(limited)); } catch { /* el historial sigue en memoria durante esta sesión */ }
}

function flushWatchHistory() {
  if (historyPersistTimer) {
    clearTimeout(historyPersistTimer);
    historyPersistTimer = null;
  }
  writeWatchHistory();
}

// El reproductor nativo informa del progreso cada 5 s; guardar en localStorage
// en cada aviso castiga la memoria flash y el hilo principal del televisor.
function scheduleWatchHistoryPersist() {
  if (historyPersistTimer) return;
  historyPersistTimer = setTimeout(() => {
    historyPersistTimer = null;
    writeWatchHistory();
  }, 12000);
}

function saveWatchProgress(channel, position, duration, completed = false) {
  if (!channel || !["series", "vod"].includes(channel.type)) return;
  const positionSeconds = Math.max(0, Number(position) || 0);
  const durationSeconds = Math.max(0, Number(duration) || 0);
  const previous = S.history.get(channel.id);
  if (positionSeconds < 5 && !previous && !completed) return;

  const isComplete = completed || (durationSeconds > 0 && positionSeconds >= durationSeconds - 15);
  const entry = {
    id: channel.id,
    type: channel.type,
    title: channel.name || "Contenido",
    series: channel.series || "",
    season: channel.season ?? null,
    episode: channel.episode ?? null,
    episodeTitle: channel.episode_title || "",
    genre: channel.group || "",
    logo: channel.logo || "",
    position: isComplete && durationSeconds > 0 ? durationSeconds : Math.floor(positionSeconds),
    duration: Math.floor(durationSeconds || previous?.duration || 0),
    completed: isComplete,
    updatedAt: Date.now(),
  };
  S.history.set(channel.id, entry);
  if (S.history.size > 200) {
    const limited = [...S.history.values()]
      .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0))
      .slice(0, 200);
    S.history = new Map(limited.map(item => [item.id, item]));
  }
  scheduleWatchHistoryPersist();
}

function nextSeriesEpisode(channel) {
  if (!channel || channel.type !== "series" || !channel.series) return null;
  const episodes = seriesStore.episodesFor(channel.series);
  const index = episodes.findIndex(item => item.id === channel.id);
  return index >= 0 ? episodes[index + 1] || null : null;
}

function handlePlaybackEnded(channel, position, duration) {
  saveWatchProgress(channel, position, duration, true);
  if (channel?.type !== "series") return;
  const next = nextSeriesEpisode(channel);
  if (!next) {
    setToast(`Terminaste los capítulos disponibles de ${channel.series}.`);
    return;
  }
  setToast(`Siguiente capítulo: ${next.episode_title || next.name}`);
  play(next.id, { zap: true });
}

function headerSolid() {
  return S.view !== "home" || window.scrollY > 24;
}

function updateHeaderState() {
  const top = $app.querySelector(".top");
  if (top) top.classList.toggle("is-scrolled", headerSolid());
}

// El héroe de Inicio muestra un esqueleto hasta que llegan sus metadatos:
// se piden en cuanto se pinta y se sustituye solo el bloque del héroe.
function primeHomeHero() {
  if (S.view !== "home" || S.q.trim()) return;
  const pending = $app.querySelector('.hero-billboard[data-hero-pending="1"]');
  if (!pending) return;
  const type = pending.dataset.heroType;
  const key = pending.dataset.heroKey;
  if (!key) return;
  if (type === "movie") requestCatalogMetadata("movie", key);
  else if (type === "series") requestCatalogMetadata("series", key);
}

function refreshHomeHero() {
  if (S.view !== "home" || S.q.trim()) return;
  const root = document.getElementById("results") || $app;
  const active = document.activeElement;
  const focusSelector = active?.closest?.(".hero-billboard") ? activeSelector() : null;
  const changed = updateHomeHero(root, {
    channels: S.channels,
    seriesIndex: S.seriesIndex,
    history: S.history,
    movieMetadata: S.movieMetadata,
    seriesMetadata: S.seriesMetadata,
    catalogComplete: S.catalogComplete,
    hasChannel: channelExists,
  });
  if (!changed) return;
  if (focusSelector) {
    let el = null;
    try { el = document.querySelector(focusSelector); } catch { el = null; }
    el?.focus({ preventScroll: true });
  }
  primeHomeHero();
}

function render() {
  const base = baseViewChannels();
  const list = visibleFrom(base);
  const groups = groupsFor(base);
  S.visibleLimit = S.pageSize;
  prefetchedHomeRows.clear();
  clearTimeout(homePrefetchTimer);
  $app.innerHTML = `
    <header class="top${headerSolid() ? " is-scrolled" : ""}">
      <span class="brand">IPTV Local</span>
      <nav class="tabs" role="tablist" aria-label="Secciones">
        ${TABS.map(([k, l]) => `<button type="button" role="tab" class="tab" data-focus data-tab="${k}" aria-selected="${S.view === k}" aria-controls="results">${l}</button>`).join("")}
      </nav>
      <div class="top-actions">
        <button type="button" class="search-trigger" data-focus data-action="search" aria-label="Buscar en el catálogo">${ICONS.search}<span>Buscar</span><kbd aria-hidden="true">/</kbd></button>
        ${TOP_LINKS.map(([k, l, icon]) => `<button type="button" class="top-link${S.view === k ? " is-active" : ""}" data-focus data-tab="${k}" aria-label="${l}"${S.view === k ? ' aria-current="page"' : ""}>${ICONS[icon]}<span>${l}</span></button>`).join("")}
        <button type="button" class="icon-btn" data-focus data-action="refresh" aria-label="${S.refreshing ? "Actualizando listas…" : "Actualizar listas"}" ${S.refreshing ? "disabled" : ""}>${ICONS.refresh}</button>
        ${isNativeApp ? `<button type="button" class="icon-btn" data-focus data-action="update" aria-label="Actualizar aplicación">${ICONS.update}</button>` : ""}
        <button type="button" class="icon-btn" data-focus data-action="settings" aria-label="Configurar servidor">${ICONS.settings}</button>
        <button type="button" class="icon-btn" data-focus data-action="help" aria-label="Ayuda de controles">${ICONS.help}</button>
      </div>
    </header>
    <nav id="groups" class="groups" aria-label="Categorías" ${groups.length ? "" : "hidden"}>${groupsMarkup(groups)}</nav>
    <main id="results" role="tabpanel" class="view-enter">${contentMarkup(list)}</main>
    <div id="live-status" class="sr-only" role="status" aria-live="polite"></div>
    <div id="toast" class="toast" role="status" aria-live="polite" hidden></div>`;
  updateStatus(resultCount(list));
  observeCatalogCards();
  primeHomeHero();
  updateHeaderState();
}

function renderResults() {
  const state = captureFocusState();
  const base = baseViewChannels();
  const list = visibleFrom(base);
  const groups = groupsFor(base);
  const groupsEl = document.getElementById("groups");
  if (groupsEl) {
    groupsEl.hidden = !groups.length;
    groupsEl.innerHTML = groupsMarkup(groups);
  }
  const main = document.getElementById("results");
  if (main) {
    main.innerHTML = contentMarkup(list);
    if (S.view === "home") {
      prefetchedHomeRows.clear();
      clearTimeout(homePrefetchTimer);
    }
  }
  updateStatus(resultCount(list));
  observeCatalogCards();
  primeHomeHero();
  restoreFocusState(state);
  updateHeaderState();
}

function captureFocusState() {
  const active = document.activeElement;
  const selector = activeSelector();
  const rows = new Map();
  for (const row of document.querySelectorAll(".media-row")) {
    const key = row.dataset.rowKey;
    const track = row.querySelector(".media-row-track");
    if (key && track) rows.set(key, track.scrollLeft);
  }
  return { selector, rows, scrollY: window.scrollY };
}

function restoreFocusState(state) {
  if (!state) return;
  for (const [key, left] of state.rows) {
    const track = document.querySelector(`.media-row[data-row-key="${CSS.escape(key)}"] .media-row-track`);
    if (track) track.scrollLeft = left;
  }
  window.scrollTo(0, state.scrollY);
  if (state.selector) {
    let el = null;
    try { el = document.querySelector(state.selector); } catch { el = null; }
    if (el) el.focus({ preventScroll: true });
  }
}

const searchPanel = {
  query: "", expanded: [], expandedQuery: "", limit: 60,
  actors: [], actorsQuery: "",
  timer: null, expandTimer: null, actorTimer: null, requestId: 0,
};
let panelObserver = null;

function rememberSearch(term) {
  const q = String(term || "").trim();
  if (!q) return;
  recentSearches = [q, ...recentSearches.filter(item => item.toLowerCase() !== q.toLowerCase())].slice(0, 6);
  try { localStorage.setItem(RECENT_SEARCH_KEY, JSON.stringify(recentSearches)); } catch { /* solo durante la sesión */ }
}

function openSearchPanel(initial = "") {
  if (!$search) return;
  if (!$search.open) $search.showModal();
  $searchInput.value = initial;
  searchPanel.query = initial;
  searchPanel.expanded = [];
  searchPanel.expandedQuery = "";
  searchPanel.actors = [];
  searchPanel.actorsQuery = "";
  searchPanel.limit = 60;
  clearTimeout(searchPanel.timer);
  clearTimeout(searchPanel.expandTimer);
  clearTimeout(searchPanel.actorTimer);
  searchPanel.requestId++;
  renderSearchPanel();
  $searchInput.focus({ preventScroll: true });
  if (initial.trim()) schedulePanelSearch(0);
}

function schedulePanelSearch(delay = 140) {
  const q = searchPanel.query.trim();
  clearTimeout(searchPanel.timer);
  clearTimeout(searchPanel.expandTimer);
  clearTimeout(searchPanel.actorTimer);
  const requestId = ++searchPanel.requestId;
  if (searchPanel.expandedQuery !== q) {
    searchPanel.expanded = [];
    searchPanel.expandedQuery = "";
  }
  if (searchPanel.actorsQuery !== q) {
    searchPanel.actors = [];
    searchPanel.actorsQuery = "";
  }
  searchPanel.timer = setTimeout(() => {
    if (searchPanel.query.trim() !== q) return;
    if (q && !S.catalogComplete) {
      setToast("Cargando el resto del catálogo…");
      catalogReady.then(() => {
        if (requestId !== searchPanel.requestId || searchPanel.query.trim() !== q) return;
        renderSearchPanel();
      });
      return;
    }
    renderSearchPanel();
  }, delay);
  const rerenderWhenReady = () => {
    if (requestId !== searchPanel.requestId || searchPanel.query.trim() !== q) return;
    if (S.catalogComplete) {
      renderSearchPanel();
    } else {
      catalogReady.then(() => {
        if (requestId !== searchPanel.requestId || searchPanel.query.trim() !== q) return;
        renderSearchPanel();
      });
    }
  };
  if (q.length >= 2) {
    searchPanel.actorTimer = setTimeout(async () => {
      if (requestId !== searchPanel.requestId || searchPanel.query.trim() !== q) return;
      try {
        const res = await api.personSearch(q);
        if (requestId !== searchPanel.requestId || searchPanel.query.trim() !== q) return;
        searchPanel.actors = Array.isArray(res?.results) ? res.results : [];
        searchPanel.actorsQuery = q;
      } catch {
        if (requestId !== searchPanel.requestId || searchPanel.query.trim() !== q) return;
        searchPanel.actors = [];
        searchPanel.actorsQuery = q;
      }
      rerenderWhenReady();
    }, 350);
  }
  if (q.length >= 3) {
    searchPanel.expandTimer = setTimeout(async () => {
      try {
        const res = await api.expandSearch(q);
        if (requestId !== searchPanel.requestId || searchPanel.query.trim() !== q) return;
        searchPanel.expanded = Array.isArray(res?.terms) ? res.terms : [];
        searchPanel.expandedQuery = q;
        rerenderWhenReady();
      } catch {
        // La búsqueda local sigue funcionando aunque falle la expansión en TMDB.
      }
    }, 400);
  }
}

function renderSearchPanel() {
  if (!$searchResults) return;
  panelObserver?.disconnect();
  panelObserver = null;
  const q = searchPanel.query.trim();
  if (!q) {
    const recents = recentSearches.length
      ? `<div class="search-recent">
          <div class="search-recent-head">
            <p class="series-eyebrow">BÚSQUEDAS RECIENTES</p>
            <button type="button" class="btn search-recent-clear" data-focus data-search-recent-clear>Borrar</button>
          </div>
          <div class="search-recent-list">${recentSearches.map(term => `<button type="button" class="search-recent-chip" data-focus data-recent-search="${esc(term)}">${ICONS.search}<span>${esc(term)}</span></button>`).join("")}</div>
        </div>`
      : "";
    $searchResults.innerHTML = `<div class="search-panel-empty">
      <p class="search-panel-lead">Busca películas, series o canales en todo el catálogo.</p>
      <p class="search-panel-hint">Escribe al menos 2 letras para empezar. Pulsa <b>Atrás</b> o <b>Esc</b> para cerrar.</p>
      ${recents}
    </div>`;
    return;
  }
  if (q.length < 2) {
    $searchResults.innerHTML = `<div class="search-panel-empty">
      <p class="search-panel-lead">Escribe un poco más…</p>
      <p class="search-panel-hint">Con 2 letras ya empiezas a buscar en el catálogo.</p>
    </div>`;
    return;
  }
  const expanded = searchPanel.expandedQuery === q ? searchPanel.expanded : [];
  const actors = searchPanel.actorsQuery === q ? searchPanel.actors : [];
  const results = searchAll(q, expanded);
  $searchResults.innerHTML = SearchResults(results, {
    q,
    compact: true,
    movieMetadata: S.movieMetadata,
    seriesMetadata: S.seriesMetadata,
    seriesIndex: S.seriesIndex,
    visibleLimit: searchPanel.limit,
    persons: actors,
  });
  observeSearchPanelCards();
}

function observeSearchPanelCards() {
  panelObserver?.disconnect();
  panelObserver = null;
  if (!$searchResults) return;
  const cards = [...$searchResults.querySelectorAll(".poster-card")].filter(card => {
    if (card.dataset.series !== undefined) return !S.seriesMetadata.has(card.dataset.series);
    if (card.dataset.type === "vod") return !S.movieMetadata.has(card.dataset.id);
    return false;
  });
  if (!cards.length) return;
  const loadCard = card => card.dataset.series !== undefined
    ? requestCatalogMetadata("series", card.dataset.series)
    : requestCatalogMetadata("movie", card.dataset.id);
  if (!("IntersectionObserver" in window)) {
    cards.slice(0, 8).forEach(loadCard);
    return;
  }
  panelObserver = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      panelObserver?.unobserve(entry.target);
      loadCard(entry.target);
    }
  }, { root: $searchResults, rootMargin: isLowRamDevice ? "80px 0px" : "120px 0px" });
  cards.forEach(card => panelObserver.observe(card));
}

function observeCatalogCards() {
  catalogObserver?.disconnect();
  catalogObserver = null;
  if (S.searchTyping) return;
  const isSearch = !!S.q.trim();
  const isHome = S.view === "home";
  const canLoadSeries = (S.view === "series" && !S.selectedSeries) || isHome || isSearch;
  const canLoadMovies = S.view === "vod" || S.view === "favs" || isHome || isSearch;
  if (!canLoadSeries && !canLoadMovies) return;

  const cards = [...document.querySelectorAll(".poster-card")].filter(card => {
    if (card.dataset.series !== undefined) return canLoadSeries && !S.seriesMetadata.has(card.dataset.series);
    if (card.dataset.type === "vod") return canLoadMovies && !S.movieMetadata.has(card.dataset.id);
    return false;
  });
  if (!cards.length) return;

  const loadCard = card => card.dataset.series !== undefined
    ? requestCatalogMetadata("series", card.dataset.series)
    : requestCatalogMetadata("movie", card.dataset.id);

  if ("IntersectionObserver" in window) {
    catalogObserver = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        catalogObserver?.unobserve(entry.target);
        loadCard(entry.target);
      }
    }, { rootMargin: isLowRamDevice ? "80px 0px" : "120px 0px" });
    cards.forEach(card => catalogObserver.observe(card));
  } else {
    cards.slice(0, 8).forEach(loadCard);
  }
}

function enqueueCatalogMetadata(entry) {
  if (!entry.lowPriority) {
    const firstLow = catalogMetadataQueue.findIndex(queued => queued.lowPriority);
    if (firstLow >= 0) {
      catalogMetadataQueue.splice(firstLow, 0, entry);
      return;
    }
  }
  catalogMetadataQueue.push(entry);
}

function promoteCatalogMetadata(requestKey) {
  const item = catalogMetadataItems.get(requestKey);
  if (item) item.lowPriority = false;
  const index = catalogMetadataQueue.findIndex(queued => queued.requestKey === requestKey && queued.lowPriority);
  if (index < 0) return;
  const [entry] = catalogMetadataQueue.splice(index, 1);
  entry.lowPriority = false;
  enqueueCatalogMetadata(entry);
}

function requestCatalogMetadata(type, key, { prefetch = false } = {}) {
  if (!key) return Promise.resolve(null);
  const map = type === "series" ? S.seriesMetadata : S.movieMetadata;
  const pending = type === "series" ? S.seriesMetadataPending : S.movieMetadataPending;
  if (map.has(key)) return Promise.resolve(map.get(key));
  const requestKey = `${type}:${key}`;
  if (catalogMetadataPromises.has(requestKey)) {
    if (!prefetch) promoteCatalogMetadata(requestKey);
    return catalogMetadataPromises.get(requestKey);
  }

  let resolveRequest;
  const promise = new Promise(resolve => { resolveRequest = resolve; });
  const entry = { type, key, requestKey, resolve: resolveRequest, lowPriority: prefetch };
  catalogMetadataPromises.set(requestKey, promise);
  catalogMetadataItems.set(requestKey, entry);
  pending.add(key);
  enqueueCatalogMetadata(entry);
  processCatalogMetadataQueue();
  return promise;
}

function processCatalogMetadataQueue() {
  while (catalogMetadataActive < METADATA_CONCURRENCY && catalogMetadataQueue.length) {
    const item = catalogMetadataQueue.shift();
    catalogMetadataActive++;
    fetchCatalogMetadata(item);
  }
}

function warmPoster(url) {
  const src = posterGridUrl(url);
  if (!src || posterPreloadCache.has(src)) return;
  const image = new Image();
  image.decoding = "async";
  image.referrerPolicy = "no-referrer";
  image.src = src;
  posterPreloadCache.set(src, image);
  while (posterPreloadCache.size > POSTER_PRELOAD_LIMIT) {
    posterPreloadCache.delete(posterPreloadCache.keys().next().value);
  }
}

function cardMetadataTarget(card) {
  if (card.dataset.series !== undefined) return { type: "series", key: card.dataset.series };
  if (card.dataset.type === "vod" && card.dataset.id) return { type: "movie", key: card.dataset.id };
  if (card.dataset.historyPlay !== undefined && card.dataset.id) {
    const item = S.history.get(card.dataset.id);
    if (item?.type === "series") return { type: "series", key: item.series || item.title };
    if (item?.type === "vod") return { type: "movie", key: item.id };
  }
  return null;
}

function prefetchNextHomeRow(active) {
  if (S.view !== "home" || S.q.trim()) return;
  const rows = [...document.querySelectorAll("#results .media-row")];
  if (!rows.length) return;

  let start = 0;
  if (!active?.closest?.(".hero-billboard")) {
    const row = active?.closest?.(".media-row");
    const index = rows.indexOf(row);
    if (index < 0) return;
    start = index + 1;
  }

  for (let i = start; i < Math.min(rows.length, start + 3); i++) {
    const row = rows[i];
    const rowKey = row.dataset.rowKey || `idx-${i}`;
    if (prefetchedHomeRows.has(rowKey)) continue;
    const targets = [];
    const seen = new Set();
    for (const card of row.querySelectorAll(".poster-card")) {
      const target = cardMetadataTarget(card);
      if (!target?.key) continue;
      const id = `${target.type}:${target.key}`;
      if (seen.has(id)) continue;
      seen.add(id);
      targets.push(target);
    }
    if (!targets.length) continue;

    prefetchedHomeRows.add(rowKey);
    prefetchMetadataBatch(targets.slice(0, HOME_PREFETCH_METADATA_LIMIT));
    break;
  }
}

// Agrupa la precarga de una fila en una sola petición por lotes para reducir
// el número de llamadas al backend; los elementos que ya estaban en cola se
// promocionan para que terminen cuanto antes.
function prefetchMetadataBatch(targets) {
  const movies = [];
  const series = [];
  const entries = [];
  for (const target of targets) {
    const map = target.type === "series" ? S.seriesMetadata : S.movieMetadata;
    if (map.has(target.key)) {
      warmPoster(map.get(target.key)?.poster_url);
      continue;
    }
    const requestKey = `${target.type}:${target.key}`;
    if (catalogMetadataPromises.has(requestKey)) {
      promoteCatalogMetadata(requestKey);
      continue;
    }
    let resolveRequest;
    const promise = new Promise(resolve => { resolveRequest = resolve; });
    const entry = { type: target.type, key: target.key, requestKey, resolve: resolveRequest, lowPriority: true };
    catalogMetadataPromises.set(requestKey, promise);
    catalogMetadataItems.set(requestKey, entry);
    const pending = target.type === "series" ? S.seriesMetadataPending : S.movieMetadataPending;
    pending.add(target.key);
    entries.push(entry);
    if (target.type === "series") series.push(target.key);
    else movies.push(target.key);
  }
  if (!entries.length) return;

  api.metadataBatch({ movies, series })
    .then(result => {
      for (const entry of entries) {
        const data = (entry.type === "series" ? result?.series?.[entry.key] : result?.movies?.[entry.key])
          || { available: false, message: "No se pudo consultar TMDB." };
        finishCatalogMetadata(entry, data);
      }
    })
    .catch(() => {
      for (const entry of entries) {
        finishCatalogMetadata(entry, { available: false, message: "No se pudo consultar TMDB." });
      }
    });
}

function finishCatalogMetadata(item, data) {
  const map = item.type === "series" ? S.seriesMetadata : S.movieMetadata;
  const pending = item.type === "series" ? S.seriesMetadataPending : S.movieMetadataPending;
  setBoundedMeta(map, item.key, data);
  item.resolve(data);
  updatePosterCard(item.type, item.key, data);
  if (data?.poster_url) warmPoster(data.poster_url);
  pending.delete(item.key);
  catalogMetadataPromises.delete(item.requestKey);
  catalogMetadataItems.delete(item.requestKey);
  if (!item.lowPriority) refreshHomeHero();
  if (item.type === "series" && S.view === "series" && S.selectedSeries === item.key) {
    const selector = activeSelector();
    const scrollY = window.scrollY;
    renderResults();
    if (selector) focusEl(selector);
    window.scrollTo(0, scrollY);
  }
}

function scheduleHomePrefetch(target) {
  if (S.view !== "home" || S.q.trim()) return;
  if (!target?.closest?.(".media-row, .hero-billboard")) return;
  clearTimeout(homePrefetchTimer);
  homePrefetchTimer = setTimeout(() => prefetchNextHomeRow(target), 160);
}

async function fetchCatalogMetadata(item) {
  let data;
  try {
    data = item.type === "series"
      ? await api.seriesMetadata(item.key)
      : await api.metadata(item.key);
  } catch (error) {
    data = { available: false, message: error?.message || "No se pudo consultar TMDB." };
  }
  try {
    finishCatalogMetadata(item, data);
  } finally {
    catalogMetadataActive--;
    processCatalogMetadataQueue();
  }
}

function updatePosterCard(type, key, data) {
  if (!data?.available) return;
  const selector = type === "series"
    ? `.poster-card[data-series="${CSS.escape(key)}"]`
    : `.poster-card[data-id="${CSS.escape(key)}"][data-type="vod"]`;
  const cards = document.querySelectorAll(selector);
  if (!cards.length) return;

  for (const card of cards) {
  if (data.poster_url) {
    const artwork = card.querySelector(".poster-artwork");
    let image = artwork?.querySelector("img");
    if (artwork && !image) {
      image = document.createElement("img");
      image.alt = "";
      image.loading = "lazy";
      image.decoding = "async";
      image.referrerPolicy = "no-referrer";
      image.onload = () => artwork.classList.add("has-image");
      image.onerror = () => { image.remove(); artwork.classList.remove("has-image"); };
      artwork.prepend(image);
    }
    const src = posterGridUrl(data.poster_url);
    if (image && image.getAttribute("src") !== src) image.src = src;
    if (image) image.removeAttribute("srcset");
    artwork?.classList.remove("logo-fallback");
  }
  if (data.title) {
    const title = card.querySelector(".poster-title");
    if (title) title.textContent = data.title;
  }
  if (type === "movie" && data.year) {
    const caption = card.querySelector(".poster-caption");
    if (caption) caption.textContent = data.year;
  }
  const rating = card.querySelector(".poster-rating");
  if (rating && Number(data.rating) > 0) {
    rating.hidden = false;
    rating.textContent = `★ ${Number(data.rating).toFixed(1)}`;
  }
  }
}

function showBoot(text = "Cargando contenido…") {
  $app.innerHTML = `<div class="boot" role="status" aria-live="polite"><span class="loading-spinner" aria-hidden="true"></span><span>${esc(text)}</span></div>`;
}

function activeSelector() {
  const el = document.activeElement;
  if (!el || !$app.contains(el)) return null;
  if (el.dataset?.action === "search" || el.classList.contains("search-trigger")) return '[data-action="search"]';
  const d = el.dataset || {};
  let inner = null;
  if (d.homeMore) {
    inner = `[data-home-more="${CSS.escape(d.homeMore)}"]${d.homeGroup ? `[data-home-group="${CSS.escape(d.homeGroup)}"]` : ""}`;
  } else if (el.classList.contains("hero-info-btn") && (d.id || d.series)) {
    inner = d.series !== undefined
      ? `.hero-info-btn[data-series="${CSS.escape(d.series)}"]`
      : `.hero-info-btn[data-id="${CSS.escape(d.id)}"]`;
  } else if (d.historyPlay !== undefined) {
    inner = `[data-id="${CSS.escape(d.id)}"][data-history-play]`;
  } else if (d.fav !== undefined) {
    inner = `[data-fav="${CSS.escape(d.fav)}"]`;
  } else if (d.id) {
    inner = `[data-id="${CSS.escape(d.id)}"]`;
  } else if (d.tab) {
    inner = `[data-tab="${CSS.escape(d.tab)}"]`;
  } else if (d.group) {
    inner = `[data-group="${CSS.escape(d.group)}"]`;
  } else if (d.seriesBack !== undefined) {
    inner = "[data-series-back]";
  } else if (d.personBack !== undefined) {
    inner = "[data-person-back]";
  } else if (d.personRetry !== undefined) {
    inner = "[data-person-retry]";
  } else if (d.series !== undefined) {
    inner = `[data-series="${CSS.escape(d.series)}"]`;
  } else if (d.season !== undefined) {
    inner = `[data-season="${CSS.escape(d.season)}"]`;
  } else if (d.action) {
    inner = `[data-action="${CSS.escape(d.action)}"]`;
  } else if (el.classList.contains("search")) {
    inner = ".search";
  }
  if (!inner) return null;
  const row = el.closest(".media-row");
  if (row?.dataset.rowKey) {
    return `.media-row[data-row-key="${CSS.escape(row.dataset.rowKey)}"] ${inner}`;
  }
  return inner;
}

function focusEl(selector, fallback = "[data-focus]") {
  let el = null;
  if (selector) { try { el = document.querySelector(selector); } catch { el = null; } }
  el = el || document.querySelector(fallback) || document.querySelector("[data-focus]");
  el?.focus({ preventScroll: true });
  return !!el;
}

function focusFirstContent() {
  const selectors = [
    "#results .media-row-track [data-focus]:not(:disabled)",
    "#results .catalog-grid [data-focus]:not(:disabled)",
    "#results .grid [data-focus]:not(:disabled)",
    "#results .watch-history-list [data-focus]:not(:disabled)",
    "#results [data-focus]:not(:disabled)",
  ];
  for (const sel of selectors) {
    const el = document.querySelector(sel);
    if (el) { el.focus({ preventScroll: true }); return true; }
  }
  return false;
}

function restoreFocus() {
  const selector = S.lastFocusSelector
    || (S.lastFocus ? `[data-id="${CSS.escape(S.lastFocus)}"]` : null);
  if (selector) {
    let el = null;
    try { el = document.querySelector(selector); } catch { el = null; }
    if (el) { el.focus({ preventScroll: true }); return; }
  }
  if (focusFirstContent()) return;
  focusEl(`[data-tab="${S.view}"]`);
}

const player = new MediaPlayer($player, {
  onClose: () => {
    remote.enabled = true; S.playing = null;
    flushWatchHistory();
    resumeSearchIndex();
    if (S.view === "favs" && S.lastFocus && !S.favs.has(S.lastFocus)) render();
    if (S.view === "history") renderResults();
    restoreFocus();
  },
  onMenu: () => toggleActiveFavorite(),
  onProgress: (channel, position, duration) => saveWatchProgress(channel, position, duration),
  onEnded: (channel, position, duration) => handlePlaybackEnded(channel, position, duration),
  onZap: direction => {
    const list = S.playing?.type === "series" && S.playing.series
      ? seriesStore.episodesFor(S.playing.series)
      : visible();
    if (list.length < 2) return;
    const index = list.findIndex(c => c.id === S.playing?.id);
    if (index < 0) return;
    const next = list[(index + direction + list.length) % list.length];
    if (next) play(next.id, { zap: true });
  },
});

const remote = new RemoteFocus({
  onBack: () => goBack(),
  onMenu: () => toggleActiveFavorite(),
});

function goBack() {
  if (player.isOpen) { player.close(); return; }
  const dialog = document.querySelector("dialog[open]");
  if (dialog) {
    const cancel = dialog.querySelector("[data-dialog-close]");
    if (cancel && !cancel.hidden) dialog.close();
    return;
  }
  if (S.selectedSeries) {
    const prev = S.selectedSeries;
    const returnView = S.seriesReturnView;
    const returnSelector = S.seriesReturnSelector;
    S.selectedSeries = null; S.selectedSeason = "all";
    S.seriesReturnView = null; S.seriesReturnSelector = null;
    if (returnView) {
      S.view = returnView;
      render();
      const fallback = returnView === "person" ? "[data-person-back]" : `[data-tab="${CSS.escape(returnView)}"]`;
      focusEl(returnSelector, fallback);
      return;
    }
    render();
    focusEl(prev ? `[data-series="${CSS.escape(prev)}"]` : "[data-series]");
    return;
  }
  if (S.person) {
    closePersonView();
    return;
  }
  if (S.fromHome && S.homeEntry) {
    const entry = S.homeEntry;
    S.fromHome = false; S.homeEntry = null;
    S.view = "home"; S.group = "Todos"; S.selectedSeries = null; S.selectedSeason = "all";
    render();
    const sel = entry.rowKey
      ? `.media-row[data-row-key="${CSS.escape(entry.rowKey)}"] [data-home-more]`
      : null;
    if (!focusEl(sel, `[data-tab="home"]`)) focusFirstContent();
    window.scrollTo(0, Number(entry.scrollY) || 0);
    return;
  }
  if (S.q) {
    resetSearchState();
    S.visibleLimit = S.pageSize;
    render(); focusEl(".search");
    return;
  }
  if (S.group !== "Todos") {
    S.group = "Todos"; render(); focusEl('[data-group="Todos"]');
    return;
  }
  if (S.view !== "home") {
    S.view = "home"; S.group = "Todos"; S.selectedSeries = null; S.selectedSeason = "all";
    S.fromHome = false; S.homeEntry = null;
    render(); focusEl('[data-tab="home"]');
  }
}

function syncFavButtons(id) {
  const on = S.favs.has(id);
  for (const btn of document.querySelectorAll(`[data-fav="${CSS.escape(id)}"]`)) {
    btn.setAttribute("aria-pressed", String(on));
    btn.setAttribute("aria-label", on ? "Quitar de favoritos" : "Añadir a favoritos");
  }
}

async function toggleFav(id) {
  if (!id) return;
  const on = !S.favs.has(id);
  on ? S.favs.add(id) : S.favs.delete(id);
  syncFavButtons(id);
  try {
    await api.setFavorite(id, on);
    setToast(on ? "Añadido a favoritos" : "Quitado de favoritos");
  } catch {
    on ? S.favs.delete(id) : S.favs.add(id);
    syncFavButtons(id);
    setToast("No se pudo guardar el favorito");
    return;
  }
  if (S.view === "favs" && !on && !player.isOpen && !$info?.open) {
    renderResults();
    focusEl('[data-tab="favs"]');
  }
}

async function fetchFullCatalog() {
  try {
    const [live, vod, series] = await Promise.all([
      api.channels("live"), api.channels("vod"), api.seriesCompact(),
    ]);
    return { channels: [...live, ...vod], series };
  } catch {
    const all = await api.channels();
    const channels = [];
    const series = [];
    for (const channel of all) {
      if (channel.type === "series") series.push(channel);
      else channels.push(channel);
    }
    return { channels, series };
  }
}

async function refreshAll() {
  if (S.refreshing) return;
  S.refreshing = true;
  const btn = document.querySelector('[data-action="refresh"]');
  if (btn) { btn.disabled = true; btn.setAttribute("aria-label", "Actualizando listas…"); }
  setToast("Actualizando listas…");
  try {
    await api.refresh();
    S.seriesMetadata.clear();
    S.movieMetadata.clear();
    const [catalog, favs] = await Promise.all([
      fetchFullCatalog(), api.favorites().catch(() => []),
    ]);
    catalogLoadId++;
    catalogReady = Promise.resolve();
    replaceCatalog(catalog.channels, catalog.series);
    S.catalogComplete = true;
    Object.assign(S, { favs: new Set(favs), refreshing: false });
    const state = captureFocusState();
    render();
    if (state.selector && document.querySelector(state.selector)) restoreFocusState(state);
    else {
      window.scrollTo(0, state.scrollY);
      focusEl('[data-action="refresh"]');
    }
    setToast(`Listas actualizadas · ${S.channels.length + seriesStore.episodeCount} canales`);
  } catch (error) {
    S.refreshing = false;
    const btn2 = document.querySelector('[data-action="refresh"]');
    if (btn2) { btn2.disabled = false; btn2.setAttribute("aria-label", "Actualizar listas"); }
    setToast(`No se pudo actualizar: ${error?.message || "error de red"}`);
  }
}

async function toggleActiveFavorite() {
  if ($info?.open) {
    if (!S.infoChannel || !$info.querySelector("[data-info-fav]")) return;
    await toggleFav(S.infoChannel.id);
    if ($info.open && S.infoChannel) updateMovieFavoriteButton($info, S.infoChannel, S.favs);
    return;
  }
  const active = document.activeElement;
  if (!player.isOpen && active?.dataset?.type === "vod") return;
  const id = player.isOpen ? S.playing?.id : (active?.dataset?.id || active?.dataset?.fav);
  if (!id) return;
  await toggleFav(id);
}

function play(id, { zap = false } = {}) {
  const ch = findChannelById(id);
  if (!ch) {
    if (!S.catalogComplete) catalogReady.then(() => { if (findChannelById(id)) play(id, { zap }); });
    return;
  }
  const saved = S.history.get(id);
  const resumeAt = saved && !saved.completed ? Number(saved.position) || 0 : 0;
  if (!player.isOpen) {
    const active = activeSelector();
    if (active) S.lastFocusSelector = active;
    else if (S.infoReturnSelector) S.lastFocusSelector = S.infoReturnSelector;
  }
  S.playing = ch; S.lastFocus = id; remote.enabled = false;
  zap ? player.zap(ch, null, resumeAt) : player.open(ch, null, resumeAt);
}

async function openMovieInfo(channel) {
  if (!$info) { play(channel.id); return; }
  S.infoReturnSelector = activeSelector() || S.lastFocusSelector || null;
  S.infoChannel = channel;
  const requestId = ++infoRequestId;
  $info.innerHTML = renderMovieLoading(channel, S.favs);
  if (!$info.open) $info.showModal();
  $info.querySelector("[data-info-play]")?.focus({ preventScroll: true });
  try {
    const data = await requestCatalogMetadata("movie", channel.id);
    if (requestId !== infoRequestId || !$info.open || S.infoChannel?.id !== channel.id) return;
    $info.innerHTML = renderMovieInfo(channel, data, S.favs);
  } catch (error) {
    if (requestId !== infoRequestId || !$info.open || S.infoChannel?.id !== channel.id) return;
    $info.innerHTML = renderMovieInfo(channel, {
      available: false,
      message: error?.message || "No se pudo consultar TMDB.",
    }, S.favs);
  }
  $info.querySelector("[data-info-play]")?.focus({ preventScroll: true });
}

function normalizeUrl(value) {
  const v = value.trim();
  if (!v) return "";
  return /^https?:\/\//i.test(v) ? v : `http://${v}`;
}

function askServer() {
  if (!$setup) return;
  const form = $setup.querySelector("#setupForm");
  const input = $setup.querySelector("#serverInput");
  const cancel = $setup.querySelector("#setupCancel");
  if (cancel) cancel.hidden = needsServer();
  input.value = needsServer() ? "" : getBase();
  if (!$setup.open) $setup.showModal();
  input.focus();
  form.onsubmit = e => {
    e.preventDefault();
    const value = normalizeUrl(input.value);
    if (!value) { input.focus(); return; }
    setBase(value);
    $setup.close();
    load();
  };
}

function askHelp() {
  if (!$help) return;
  if (!$help.open) $help.showModal();
  $help.querySelector("[data-dialog-close]")?.focus();
}

function renderUpdate(preferredAction) {
  if (!$update) return;
  const activeAction = preferredAction || document.activeElement?.dataset?.updateAction;
  $update.innerHTML = renderUpdateDialog(updateState);
  const target = (activeAction && $update.querySelector(`[data-update-action="${activeAction}"]`))
    || $update.querySelector("[data-update-action='close']")
    || $update.querySelector("[data-focus]");
  target?.focus({ preventScroll: true });
}

async function checkUpdate() {
  if (!nativeUpdater || !$update) return;
  updateState.status = "checking";
  updateState.error = "";
  renderUpdate("close");
  try {
    const [info, remoteRaw] = await Promise.all([nativeUpdater.getInfo(), api.appVersion()]);
    const remote = remoteRaw
      ? { ...remoteRaw, versionCode: Number(remoteRaw.version_code ?? remoteRaw.versionCode ?? 0) }
      : null;
    updateState.current = info;
    updateState.remote = remote;
    updateState.canInstall = !!info?.canInstall;
    if (!remote?.available) updateState.status = "unavailable";
    else if (Number(remote.versionCode) > Number(info?.versionCode || 0)) updateState.status = "available";
    else updateState.status = "latest";
    const preferred = updateState.status === "available"
      ? (updateState.canInstall ? "install" : "permission")
      : "check";
    renderUpdate(preferred);
  } catch (error) {
    updateState.status = "error";
    const message = error?.message || "";
    updateState.error = /HTTP 404/.test(message)
      ? "El servidor aún no tiene el actualizador. Reinicia el backend y vuelve a intentarlo."
      : (message || "No se pudo comprobar la actualización.");
    renderUpdate("check");
  }
}

function openUpdateDialog() {
  if (!$update) return;
  if (!nativeUpdater) {
    setToast("La actualización solo está disponible en la app Android.");
    return;
  }
  updateState.status = "checking";
  updateState.error = "";
  updateState.percent = 0;
  updateState.received = 0;
  updateState.total = 0;
  updateState.busy = false;
  if (!$update.open) $update.showModal();
  renderUpdate("close");
  checkUpdate();
}

async function installUpdate() {
  if (!nativeUpdater || !updateState.remote) return;
  updateState.busy = true;
  updateState.status = "downloading";
  updateState.percent = 0;
  updateState.received = 0;
  updateState.total = Number(updateState.remote.size) || 0;
  updateState.error = "";
  renderUpdate("cancel");
  try {
    await nativeUpdater.downloadAndInstall({ url: `${getBase()}/api/v1/app/apk` });
    updateState.busy = false;
    updateState.status = "ready";
    renderUpdate("check");
  } catch (error) {
    updateState.busy = false;
    const code = error?.code || "";
    if (code === "CANCELLED") {
      updateState.status = "available";
      renderUpdate("install");
    } else if (code === "PERMISSION") {
      updateState.status = "permission";
      renderUpdate("permission");
    } else if (code === "SAME_VERSION") {
      updateState.status = "latest";
      renderUpdate("check");
    } else {
      updateState.status = "error";
      updateState.error = error?.message || "No se pudo descargar la actualización.";
      renderUpdate("check");
    }
  }
}

async function cancelUpdateDownload() {
  try { await nativeUpdater?.cancelDownload?.(); } catch { /* la descarga ya terminó */ }
  updateState.busy = false;
  updateState.status = "available";
  renderUpdate("install");
}

async function openInstallPermission() {
  try {
    await nativeUpdater?.openInstallSettings?.();
    updateState.status = "permission";
    renderUpdate("check");
  } catch (error) {
    updateState.status = "error";
    updateState.error = error?.message || "Abre los ajustes del sistema y permite instalar apps desconocidas.";
    renderUpdate("check");
  }
}

nativeUpdater?.addListener?.("downloadProgress", event => {
  if (updateState.status !== "downloading" || !$update?.open) return;
  const percent = Number(event?.percent);
  updateState.percent = Number.isFinite(percent) && percent >= 0 ? percent : 0;
  updateState.received = Number(event?.received) || 0;
  updateState.total = Number(event?.total) || updateState.total;
  const fill = $update.querySelector("[data-update-bar]");
  if (fill) fill.style.width = `${updateState.percent}%`;
  const progress = $update.querySelector("[data-update-progress]");
  if (progress) {
    progress.hidden = false;
    progress.setAttribute("aria-valuenow", String(updateState.percent));
  }
  const label = $update.querySelector("[data-update-progress-label]");
  if (label) {
    label.hidden = false;
    label.textContent = updateState.total > 0
      ? `Descargando… ${updateState.percent} % · ${formatBytes(updateState.received)} de ${formatBytes(updateState.total)}`
      : `Descargando… ${formatBytes(updateState.received)}`;
  }
});

async function loadRestCatalog(loadId) {
  try {
    const [vod, series] = await Promise.all([api.channels("vod"), api.seriesCompact()]);
    if (loadId !== catalogLoadId) return;
    addCatalog(vod, series);
    S.catalogComplete = true;
    if (S.q.trim() || ["home", "vod", "series", "favs", "history"].includes(S.view)) renderResults();
  } catch {
    if (loadId !== catalogLoadId) return;
    try {
      const all = await api.channels();
      if (loadId !== catalogLoadId) return;
      const channels = [];
      const series = [];
      for (const channel of all) {
        if (channel.type === "series") series.push(channel);
        else channels.push(channel);
      }
      addCatalog(channels, series);
      S.catalogComplete = true;
      renderResults();
    } catch {
      if (loadId !== catalogLoadId) return;
      S.catalogComplete = true;
      scheduleSearchIndex();
      setToast("No se pudo cargar el resto del catálogo");
      if (S.q.trim() || S.view === "home") renderResults();
    }
  }
}

async function load() {
  showBoot(needsServer() ? "Configura el servidor para continuar…" : "Cargando contenido…");
  try {
    const loadId = ++catalogLoadId;
    const [live, favs] = await Promise.all([
      api.channels("live"), api.favorites().catch(() => []),
    ]);
    if (loadId !== catalogLoadId) return;
    setCatalog(live);
    S.catalogComplete = false;
    catalogReady = loadRestCatalog(loadId);
    Object.assign(S, { favs: new Set(favs), refreshing: false });
    render();
    const sel = S.lastFocus ? `[data-id="${CSS.escape(S.lastFocus)}"]` : null;
    if (!focusEl(sel, `[data-tab="${S.view}"]`)) remote.focusFirst($app);
  } catch (error) {
    $app.innerHTML = `<div class="empty error" role="alert">
      <p>No se pudo conectar con ${esc(getBase() || "el servidor")}.</p>
      <p class="t">${esc(error?.message || "Error de conexión")}</p>
      <div class="dialog-actions center">
        <button type="button" class="btn primary" data-focus id="retry">Reintentar</button>
        <button type="button" class="btn" data-focus id="change">Cambiar servidor</button>
        <button type="button" class="btn" data-focus id="helpError">Ayuda</button>
      </div>
    </div>`;
    $app.querySelector("#retry").onclick = () => load();
    $app.querySelector("#change").onclick = () => askServer();
    $app.querySelector("#helpError").onclick = () => askHelp();
    $app.querySelector("#retry").focus();
  }
}

function openChannelById(id) {
  const channel = findChannelById(id);
  if (!channel) {
    if (!S.catalogComplete) {
      catalogReady.then(() => { if (findChannelById(id)) openChannelById(id); });
    }
    return;
  }
  if (channel.type === "vod") openMovieInfo(channel);
  else play(channel.id);
}

function openSeriesDetail(title, { returnView = null, returnSelector = null } = {}) {
  resetSearchState();
  S.seriesReturnView = returnView;
  S.seriesReturnSelector = returnSelector;
  S.view = "series";
  S.group = "Todos";
  S.fromHome = false;
  S.homeEntry = null;
  S.selectedSeries = title;
  S.selectedSeason = "all";
  S.visibleLimit = S.pageSize;
  render();
  window.scrollTo(0, 0);
  focusEl('[data-season="all"]');
  requestCatalogMetadata("series", title);
}

function clearPersonNavigation() {
  if (!S.person) return;
  personRequestId++;
  S.person = null;
  S.personReturn = null;
}

async function loadPersonCredits() {
  const person = S.person;
  if (!person) return;
  const requestId = ++personRequestId;
  try {
    const data = await api.personCredits(person.id);
    if (requestId !== personRequestId || S.person !== person) return;
    S.person = {
      ...person,
      name: data?.name || person.name,
      profile_url: data?.profile_url || person.profile_url,
      loading: false,
      error: "",
      data,
    };
    if (S.view !== "person") return;
    renderResults();
    focusEl("[data-person-back]");
  } catch (error) {
    if (requestId !== personRequestId || S.person !== person) return;
    S.person = {
      ...person,
      loading: false,
      error: error?.message || "No se pudo consultar TMDB.",
      data: null,
    };
    if (S.view !== "person") return;
    renderResults();
    focusEl("[data-person-back]");
  }
}

function openPersonView(person, { returnSelector = null, returnScroll = null } = {}) {
  if (!person?.id) return;
  resetSearchState();
  const returnState = S.person && S.personReturn ? S.personReturn : {
    view: S.view === "person" ? "home" : S.view,
    group: S.group,
    selectedSeries: S.selectedSeries,
    selectedSeason: S.selectedSeason,
    fromHome: S.fromHome,
    homeEntry: S.homeEntry,
    selector: returnSelector,
    scrollY: returnScroll ?? window.scrollY,
  };
  S.personReturn = returnState;
  S.person = {
    id: Number(person.id),
    name: person.name || "",
    profile_url: person.profile_url || "",
    loading: true,
    error: "",
    data: null,
  };
  S.view = "person";
  S.group = "Todos";
  S.selectedSeries = null;
  S.selectedSeason = "all";
  S.fromHome = false;
  S.homeEntry = null;
  S.visibleLimit = S.pageSize;
  render();
  window.scrollTo(0, 0);
  focusEl("[data-person-back]");
  loadPersonCredits();
}

function retryPersonView() {
  if (!S.person) return;
  S.person = { ...S.person, loading: true, error: "", data: null };
  renderResults();
  focusEl("[data-person-back]");
  loadPersonCredits();
}

function closePersonView() {
  const ret = S.personReturn;
  personRequestId++;
  S.person = null;
  S.personReturn = null;
  S.view = ret?.view && ret.view !== "person" ? ret.view : "home";
  S.group = ret?.group || "Todos";
  S.selectedSeries = ret?.selectedSeries || null;
  S.selectedSeason = ret?.selectedSeason || "all";
  S.fromHome = !!ret?.fromHome;
  S.homeEntry = ret?.homeEntry || null;
  S.visibleLimit = S.pageSize;
  render();
  window.scrollTo(0, Number(ret?.scrollY) || 0);
  if (!focusEl(ret?.selector || null, `[data-tab="${CSS.escape(S.view)}"]`)) {
    if (!focusFirstContent()) focusEl(`[data-tab="${CSS.escape(S.view)}"]`);
  }
}

function switchTab(view) {
  resetSearchState();
  clearPersonNavigation();
  S.view = view;
  S.group = "Todos";
  S.selectedSeries = null;
  S.selectedSeason = "all";
  S.seriesReturnView = null;
  S.seriesReturnSelector = null;
  S.fromHome = false;
  S.homeEntry = null;
  S.visibleLimit = S.pageSize;
  render();
  window.scrollTo(0, 0);
  updateHeaderState();
  if (!focusFirstContent()) focusEl(`[data-tab="${CSS.escape(view)}"]`);
}

function openHomeMore(button) {
  const row = button.closest(".media-row");
  resetSearchState();
  clearPersonNavigation();
  S.view = button.dataset.homeMore;
  S.group = button.dataset.homeGroup || "Todos";
  S.selectedSeries = null;
  S.selectedSeason = "all";
  S.seriesReturnView = null;
  S.seriesReturnSelector = null;
  S.visibleLimit = S.pageSize;
  S.fromHome = true;
  S.homeEntry = { rowKey: row?.dataset.rowKey || "", scrollY: window.scrollY };
  render();
  window.scrollTo(0, 0);
  if (!focusFirstContent()) focusEl(`[data-tab="${CSS.escape(S.view)}"]`);
}

function seriesSelectorFor(el, title) {
  const row = el.closest(".media-row");
  if (row?.dataset.rowKey) {
    return `.media-row[data-row-key="${CSS.escape(row.dataset.rowKey)}"] [data-series="${CSS.escape(title)}"]`;
  }
  return `[data-series="${CSS.escape(title)}"]`;
}

$app.addEventListener("click", e => {
  const loadMore = e.target.closest("[data-load-more]");
  if (loadMore) {
    S.visibleLimit += S.pageSize;
    renderResults();
    document.querySelector(`[data-load-more]`)?.focus({ preventScroll: true });
    return;
  }
  const action = e.target.closest("[data-action]");
  if (action) {
    if (action.dataset.action === "search") openSearchPanel();
    else if (action.dataset.action === "refresh") refreshAll();
    else if (action.dataset.action === "settings") askServer();
    else if (action.dataset.action === "help") askHelp();
    else if (action.dataset.action === "update") openUpdateDialog();
    return;
  }
  const t = e.target.closest("[data-tab],[data-group],[data-home-more],[data-id],[data-series],[data-season],[data-series-back],[data-person-back],[data-person-retry],[data-fav],[data-history-play]");
  if (!t) return;
  if (t.dataset.personBack !== undefined) { closePersonView(); return; }
  if (t.dataset.personRetry !== undefined) { retryPersonView(); return; }
  if (t.dataset.historyPlay !== undefined) { play(t.dataset.id); return; }
  if (t.dataset.fav !== undefined) { toggleFav(t.dataset.fav); return; }
  if (t.dataset.homeMore) {
    openHomeMore(t);
    return;
  }
  if (t.dataset.tab) {
    switchTab(t.dataset.tab);
  } else if (t.dataset.group) {
    S.fromHome = false; S.homeEntry = null;
    S.group = t.dataset.group;
    S.visibleLimit = S.pageSize;
    render(); focusEl(`[data-group="${CSS.escape(S.group)}"]`);
  } else if (t.dataset.seriesBack !== undefined) {
    const prev = S.selectedSeries;
    const returnView = S.seriesReturnView;
    const returnSelector = S.seriesReturnSelector;
    S.selectedSeries = null; S.selectedSeason = "all";
    S.seriesReturnView = null; S.seriesReturnSelector = null;
    if (returnView) {
      S.view = returnView;
      render();
      const fallback = returnView === "person" ? "[data-person-back]" : `[data-tab="${CSS.escape(returnView)}"]`;
      focusEl(returnSelector, fallback);
      return;
    }
    render(); focusEl(prev ? `[data-series="${CSS.escape(prev)}"]` : "[data-series]");
  } else if (t.dataset.series !== undefined) {
    const title = t.dataset.series;
    const currentView = S.view;
    openSeriesDetail(title, {
      returnView: currentView === "series" ? null : currentView,
      returnSelector: currentView === "series" ? null : seriesSelectorFor(t, title),
    });
  } else if (t.dataset.season !== undefined) {
    S.selectedSeason = t.dataset.season;
    render(); focusEl(`[data-season="${CSS.escape(S.selectedSeason)}"]`);
  } else if (t.dataset.id) {
    openChannelById(t.dataset.id);
  }
});

$app.addEventListener("input", e => {
  if (!e.target.classList.contains("search")) return;
  S.q = e.target.value;
  S.visibleLimit = S.pageSize;
  S.searchTyping = true;
  const q = S.q.trim();
  if (q !== S.searchExpandedQuery) {
    S.searchExpanded = [];
    S.searchExpandedQuery = "";
  }
  const requestId = ++searchRequestId;
  clearTimeout(searchTimer);
  clearTimeout(expandTimer);
  clearTimeout(searchTypingTimer);

  // Espera a que termine de teclear antes de recorrer el catálogo.
  searchTimer = setTimeout(() => {
    if (S.q.trim() !== q) return;
    if (!q) { renderResults(); return; }
    if (S.catalogComplete) { renderResults(); return; }
    setToast("Cargando el resto del catálogo…");
    catalogReady.then(() => {
      if (requestId !== searchRequestId || S.q.trim() !== q) return;
      renderResults();
    });
  }, 140);

  // No encola metadatos de TMDB de resultados intermedios mientras se escribe.
  searchTypingTimer = setTimeout(() => {
    if (S.q.trim() !== q) return;
    S.searchTyping = false;
    observeCatalogCards();
  }, 600);

  if (q.length >= 3) {
    expandTimer = setTimeout(async () => {
      try {
        const res = await api.expandSearch(q);
        if (requestId !== searchRequestId || S.q.trim() !== q) return;
        S.searchExpanded = Array.isArray(res?.terms) ? res.terms : [];
        S.searchExpandedQuery = q;
        if (S.catalogComplete) {
          renderResults();
        } else {
          catalogReady.then(() => {
            if (requestId !== searchRequestId || S.q.trim() !== q) return;
            renderResults();
          });
        }
      } catch {
        // La búsqueda local sigue funcionando aunque falle la expansión en TMDB.
      }
    }, 400);
  }
});

$app.addEventListener("keydown", e => {
  if (e.target.classList.contains("search") && e.key === "Escape") {
    e.preventDefault(); e.stopPropagation();
    resetSearchState();
    e.target.value = "";
    S.visibleLimit = S.pageSize;
    renderResults();
  }
});

if ($searchInput) {
  $searchInput.addEventListener("input", () => {
    searchPanel.query = $searchInput.value;
    searchPanel.limit = 60;
    const q = searchPanel.query.trim();
    if (!q || q.length < 2) {
      clearTimeout(searchPanel.timer);
      clearTimeout(searchPanel.expandTimer);
      clearTimeout(searchPanel.actorTimer);
      searchPanel.requestId++;
      searchPanel.expanded = [];
      searchPanel.expandedQuery = "";
      searchPanel.actors = [];
      searchPanel.actorsQuery = "";
      renderSearchPanel();
    } else {
      schedulePanelSearch(140);
    }
  });
  $searchInput.addEventListener("keydown", e => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const first = $searchResults?.querySelector("[data-focus]:not(:disabled)");
    first?.focus({ preventScroll: true });
  });
}

if ($search) {
  $search.addEventListener("click", e => {
    const clear = e.target.closest?.("[data-search-clear]");
    if (clear) {
      clearTimeout(searchPanel.timer);
      clearTimeout(searchPanel.expandTimer);
      clearTimeout(searchPanel.actorTimer);
      searchPanel.requestId++;
      $searchInput.value = "";
      searchPanel.query = "";
      searchPanel.expanded = [];
      searchPanel.expandedQuery = "";
      searchPanel.actors = [];
      searchPanel.actorsQuery = "";
      searchPanel.limit = 60;
      renderSearchPanel();
      $searchInput.focus({ preventScroll: true });
      return;
    }
    const recentClear = e.target.closest?.("[data-search-recent-clear]");
    if (recentClear) {
      recentSearches = [];
      try { localStorage.removeItem(RECENT_SEARCH_KEY); } catch { /* solo memoria */ }
      renderSearchPanel();
      $searchInput.focus({ preventScroll: true });
      return;
    }
    const recent = e.target.closest?.("[data-recent-search]");
    if (recent) {
      const term = recent.dataset.recentSearch || "";
      $searchInput.value = term;
      searchPanel.query = term;
      searchPanel.limit = 60;
      searchPanel.expanded = [];
      searchPanel.expandedQuery = "";
      searchPanel.actors = [];
      searchPanel.actorsQuery = "";
      schedulePanelSearch(0);
      $searchInput.focus({ preventScroll: true });
      return;
    }
    const more = e.target.closest?.("[data-search-more]");
    if (more) {
      searchPanel.limit += 60;
      renderSearchPanel();
      const next = $searchResults?.querySelector("[data-search-more]");
      if (next) {
        next.focus({ preventScroll: true });
        next.scrollIntoView({ block: "nearest" });
      }
      return;
    }
    const person = e.target.closest?.("[data-person-id]");
    if (person) {
      if (!$searchResults?.contains(person)) return;
      const personId = Number(person.dataset.personId);
      if (!personId) return;
      rememberSearch(searchPanel.query);
      const personData = {
        id: personId,
        name: person.dataset.personName || "",
        profile_url: person.dataset.personPhoto || "",
      };
      $search.close();
      openPersonView(personData, { returnSelector: '[data-action="search"]' });
      return;
    }
    const series = e.target.closest?.("[data-series]");
    if (series) {
      if (!$searchResults?.contains(series)) return;
      rememberSearch(searchPanel.query);
      const title = series.dataset.series || "";
      const returnView = S.view;
      $search.close();
      openSeriesDetail(title || "Serie sin título", {
        returnView,
        returnSelector: '[data-action="search"]',
      });
      return;
    }
    const item = e.target.closest?.("[data-id]");
    if (item) {
      if (!$searchResults?.contains(item)) return;
      rememberSearch(searchPanel.query);
      const id = item.dataset.id || "";
      S.lastFocusSelector = '[data-action="search"]';
      $search.close();
      openChannelById(id);
    }
  });
  $search.addEventListener("close", () => {
    panelObserver?.disconnect();
    panelObserver = null;
    clearTimeout(searchPanel.timer);
    clearTimeout(searchPanel.expandTimer);
    clearTimeout(searchPanel.actorTimer);
    searchPanel.requestId++;
    if (S.person || player.isOpen || document.querySelector("dialog[open]")) return;
    if ($app.contains(document.activeElement)) return;
    document.querySelector('[data-action="search"]')?.focus({ preventScroll: true });
  });
}

// Atajo de teclado para abrir el panel de búsqueda desde cualquier vista.
document.addEventListener("keydown", e => {
  const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(e.target?.tagName);
  if (typing || document.querySelector("dialog[open]") || player.isOpen) return;
  if (e.key === "/" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k")) {
    e.preventDefault();
    openSearchPanel();
  }
});

document.addEventListener("click", e => {
  const close = e.target.closest?.("[data-dialog-close]");
  if (close) close.closest("dialog")?.close();
});
for (const dialog of [$setup, $help, $info, $update, $search].filter(Boolean)) {
  dialog.addEventListener("click", e => {
    if (e.target !== dialog) return;
    if (dialog === $setup && needsServer()) return;
    if (dialog === $update && updateState.status === "downloading") return;
    dialog.close();
  });
  dialog.addEventListener("cancel", e => {
    if (dialog === $setup && needsServer()) e.preventDefault();
    if (dialog === $update && updateState.status === "downloading") e.preventDefault();
  });
}

if ($update) {
  $update.addEventListener("click", e => {
    const button = e.target.closest?.("[data-update-action]");
    if (!button) return;
    const action = button.dataset.updateAction;
    if (action === "check") checkUpdate();
    else if (action === "install") installUpdate();
    else if (action === "cancel") cancelUpdateDownload();
    else if (action === "permission") openInstallPermission();
  });
  $update.addEventListener("close", () => {
    document.querySelector('[data-action="update"]')?.focus({ preventScroll: true });
  });
}

if ($info) {
  $info.addEventListener("click", async e => {
    const playBtn = e.target.closest?.("[data-info-play]");
    if (playBtn) {
      const channel = S.infoChannel;
      if (!channel) return;
      $info.close();
      play(channel.id);
      return;
    }
    const personBtn = e.target.closest?.("[data-person-id]");
    if (personBtn) {
      const personId = Number(personBtn.dataset.personId);
      if (!personId) return;
      const returnSelector = S.infoReturnSelector;
      const returnScroll = window.scrollY;
      const person = {
        id: personId,
        name: personBtn.dataset.personName || "",
        profile_url: personBtn.dataset.personPhoto || "",
      };
      $info.close();
      openPersonView(person, { returnSelector, returnScroll });
      return;
    }
    const favBtn = e.target.closest?.("[data-info-fav]");
    if (favBtn && S.infoChannel) {
      const channel = S.infoChannel;
      favBtn.disabled = true;
      try {
        await toggleFav(channel.id);
      } finally {
        favBtn.disabled = false;
        if ($info.open && S.infoChannel?.id === channel.id) {
          updateMovieFavoriteButton($info, channel, S.favs);
          favBtn.focus({ preventScroll: true });
        }
      }
    }
  });
  $info.addEventListener("close", () => {
    infoRequestId++;
    const channel = S.infoChannel;
    const returnSelector = S.infoReturnSelector;
    S.infoChannel = null;
    S.infoReturnSelector = null;
    if (S.person) return;
    if (channel && S.view === "favs") {
      renderResults();
      if (S.favs.has(channel.id)) focusEl(`[data-id="${CSS.escape(channel.id)}"]`, '[data-tab="favs"]');
      else focusEl('[data-tab="favs"]');
      return;
    }
    if (!player.isOpen && returnSelector) {
      let el = null;
      try { el = document.querySelector(returnSelector); } catch { el = null; }
      el?.focus({ preventScroll: true });
    }
  });
}

// Salir del reproductor con Escape/Back del mando o teclado.
document.addEventListener("keydown", e => {
  if (!player.isOpen) return;
  if (["Escape", "Backspace", "GoBack", "BrowserBack", "Back"].includes(e.key) || e.keyCode === 4 || e.keyCode === 27) {
    e.preventDefault();
    player.close();
  }
});

// Botón Atrás físico de Android cuando está disponible el plugin App de Capacitor.
const capacitorApp = window.Capacitor?.Plugins?.App;
if (capacitorApp?.addListener) {
  capacitorApp.addListener("backButton", ({ canGoBack } = {}) => {
    const dialogOpen = !!document.querySelector("dialog[open]");
    const atRoot = !player.isOpen && !dialogOpen && !S.selectedSeries && !S.person && !S.q
      && S.view === "home" && S.group === "Todos";
    if (!atRoot) { goBack(); return; }
    if (canGoBack) history.back();
    else capacitorApp.exitApp?.();
  });
  capacitorApp.addListener("resume", () => {
    if ($update?.open && ["permission", "available", "ready"].includes(updateState.status)) checkUpdate();
  });
}

// Al volver de los ajustes de permiso o del instalador, recompueba el estado.
function refreshUpdateOnReturn() {
  if (!$update?.open || document.hidden) return;
  if (["permission", "available", "ready"].includes(updateState.status)) checkUpdate();
}
document.addEventListener("visibilitychange", () => {
  refreshUpdateOnReturn();
  if (document.hidden) flushWatchHistory();
  else resumeSearchIndex();
});
window.addEventListener("focus", refreshUpdateOnReturn);
window.addEventListener("pagehide", flushWatchHistory);
nativeUpdater?.addListener?.("resumed", () => {
  if (!$update?.open) return;
  if (["permission", "available", "ready"].includes(updateState.status)) checkUpdate();
});

let headerScrollFrame = 0;
window.addEventListener("scroll", () => {
  if (headerScrollFrame) return;
  headerScrollFrame = requestAnimationFrame(() => {
    headerScrollFrame = 0;
    updateHeaderState();
  });
}, { passive: true });

// Al detenerse el foco en una fila de Inicio se anticipa la siguiente.
document.addEventListener("focusin", e => scheduleHomePrefetch(e.target));

if ("serviceWorker" in navigator && location.protocol.startsWith("http") && !window.Capacitor?.isNativePlatform?.())
  navigator.serviceWorker.register("sw.js?v=53")
    .then(registration => registration.update())
    .catch(error => console.error("No se pudo actualizar el service worker", error));

if (needsServer()) {
  showBoot("Configura el servidor para continuar…");
  askServer();
} else {
  load();
}
