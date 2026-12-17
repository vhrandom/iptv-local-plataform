import { api, getBase, setBase, needsServer } from "./services/api.js?v=34";
import { ChannelGrid, esc, fold } from "./components/ChannelGrid.js?v=33";
import { SeriesBrowser } from "./components/SeriesBrowser.js?v=33";
import { WatchHistory } from "./components/WatchHistory.js?v=33";
import { EpgGuide } from "./components/EpgGuide.js?v=33";
import { MediaPlayer } from "./components/MediaPlayer.js?v=33";
import { RemoteFocus } from "./components/RemoteFocus.js?v=33";
import { renderMovieInfo, renderMovieLoading, updateMovieFavoriteButton } from "./components/MovieInfo.js?v=33";
import { renderUpdateDialog, formatBytes } from "./components/UpdateDialog.js?v=33";
import { createSearchMatcher, normalizeSearchWords } from "./services/search.js?v=34";

const HISTORY_KEY = "iptv_watch_history_v1";

function loadWatchHistory() {
  try {
    const items = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
    return new Map(Array.isArray(items) ? items.filter(item => item?.id).map(item => [item.id, item]) : []);
  } catch {
    return new Map();
  }
}

const S = {
  channels: [], favs: new Set(), epg: {}, view: "live", group: "Todos", q: "",
  searchExpanded: [], searchExpandedQuery: "",
  playing: null, lastFocus: null, selectedSeries: null, selectedSeason: "all",
  seriesMetadata: new Map(), seriesMetadataPending: new Set(),
  movieMetadata: new Map(), movieMetadataPending: new Set(),
  history: loadWatchHistory(),
  infoChannel: null, refreshing: false,
  pageSize: 100,
  visibleLimit: 100,
};
const TABS = [["live", "En vivo"], ["vod", "Películas"], ["series", "Series"], ["guide", "Guía"], ["favs", "Favoritos"], ["history", "Historial"]];
const ICONS = {
  refresh: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg>',
  settings: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h10m4 0h2M4 17h2m4 0h10M14 4v6M8 14v6"/></svg>',
  help: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 9a2.5 2.5 0 1 1 4.3 1.7c-.9.8-1.8 1.2-1.8 2.8M12 17.5h.01"/></svg>',
  update: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v11m0 0 4-4m-4 4-4-4M5 19h14"/></svg>',
};

const $app = document.getElementById("app");
const $player = document.getElementById("player");
const $setup = document.getElementById("setup");
const $help = document.getElementById("help");
const $info = document.getElementById("infoDialog");
const $update = document.getElementById("updateDialog");
const nativeUpdater = window.Capacitor?.Plugins?.AppUpdater;
const isNativeApp = !!window.Capacitor?.isNativePlatform?.();
const updateState = {
  status: "idle", current: null, remote: null, canInstall: true,
  percent: 0, received: 0, total: 0, error: "", busy: false,
};
let searchTimer = null, statusTimer = null, infoRequestId = 0;
let catalogObserver = null;
const catalogMetadataQueue = [];
const catalogMetadataPromises = new Map();
let catalogMetadataActive = 0;

function matchesView(c) {
  if (S.view === "vod") return c.type === "vod";
  if (S.view === "series") return c.type === "series";
  if (S.view === "favs") return S.favs.has(c.id);
  if (S.view === "history") return false;
  if (S.view === "guide") return c.type !== "vod" && c.type !== "series";
  return c.type !== "vod" && c.type !== "series";
}

function baseViewChannels() {
  const query = S.q.trim();
  const matchers = query
    ? [createSearchMatcher(query), ...(S.searchExpandedQuery === query ? S.searchExpanded : []).map(createSearchMatcher)]
    : [];
  return S.channels.filter(c => {
    if (!matchesView(c)) return false;
    if (!query) return true;
    const words = normalizeSearchWords([c.name, c.series, c.episode_title, c.group].join(" "));
    return matchers.some(match => match(words));
  });
}

function visible() {
  const base = baseViewChannels();
  return base.filter(c => S.view === "series" || S.view === "guide" || S.group === "Todos" || c.group === S.group);
}

function groupsFor(base) {
  if (S.view === "series" || S.view === "guide" || S.view === "history") return [];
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
  if (S.view === "guide") return EpgGuide(list, S.epg, S.favs);
  if (S.view === "series") return SeriesBrowser(list, S);
  if (S.view === "history") return WatchHistory([...S.history.values()], S.channels);
  const rendered = list.slice(0, S.visibleLimit);
  const more = list.length > rendered.length
    ? `<div class="load-more"><button type="button" class="btn primary" data-focus data-load-more>Mostrar más (${Math.min(S.pageSize, list.length - rendered.length)} de ${list.length - rendered.length})</button></div>`
    : "";
  return ChannelGrid(rendered, S) + more;
}

function updateStatus(count) {
  const el = document.getElementById("live-status");
  if (!el) return;
  const n = count ?? visible().length;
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
  const limited = [...S.history.values()]
    .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0))
    .slice(0, 200);
  S.history = new Map(limited.map(item => [item.id, item]));
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(limited)); } catch { /* el historial sigue en memoria durante esta sesión */ }
}

function nextSeriesEpisode(channel) {
  if (!channel || channel.type !== "series" || !channel.series) return null;
  const episodes = S.channels.filter(item => item.type === "series" && item.series === channel.series)
    .sort((a, b) => (a.season ?? Number.MAX_SAFE_INTEGER) - (b.season ?? Number.MAX_SAFE_INTEGER)
      || (a.episode ?? Number.MAX_SAFE_INTEGER) - (b.episode ?? Number.MAX_SAFE_INTEGER)
      || a.name.localeCompare(b.name, "es"));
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

function render() {
  const base = baseViewChannels();
  const list = visible();
  const groups = groupsFor(base);
  S.visibleLimit = S.pageSize;
  $app.innerHTML = `
    <header class="top">
      <span class="brand">IPTV Local</span>
      <nav class="tabs" role="tablist" aria-label="Secciones">
        ${TABS.map(([k, l]) => `<button type="button" role="tab" class="tab" data-focus data-tab="${k}" aria-selected="${S.view === k}" aria-controls="results">${l}</button>`).join("")}
      </nav>
      <div class="top-actions">
        <input class="search" data-focus type="search" placeholder="Buscar canales, películas o series" value="${esc(S.q)}" aria-label="Buscar contenido" autocomplete="off">
        <button type="button" class="icon-btn" data-focus data-action="refresh" aria-label="${S.refreshing ? "Actualizando listas…" : "Actualizar listas"}" ${S.refreshing ? "disabled" : ""}>${ICONS.refresh}</button>
        ${isNativeApp ? `<button type="button" class="icon-btn" data-focus data-action="update" aria-label="Actualizar aplicación">${ICONS.update}</button>` : ""}
        <button type="button" class="icon-btn" data-focus data-action="settings" aria-label="Configurar servidor">${ICONS.settings}</button>
        <button type="button" class="icon-btn" data-focus data-action="help" aria-label="Ayuda de controles">${ICONS.help}</button>
      </div>
    </header>
    <nav id="groups" class="groups" aria-label="Categorías" ${groups.length ? "" : "hidden"}>${groupsMarkup(groups)}</nav>
    <main id="results" role="tabpanel">${contentMarkup(list)}</main>
    <div id="live-status" class="sr-only" role="status" aria-live="polite"></div>
    <div id="toast" class="toast" role="status" aria-live="polite" hidden></div>`;
  updateStatus(S.view === "history" ? S.history.size : list.length);
  observeCatalogCards();
}

function renderResults() {
  const base = baseViewChannels();
  const list = visible();
  const groups = groupsFor(base);
  const groupsEl = document.getElementById("groups");
  if (groupsEl) {
    groupsEl.hidden = !groups.length;
    groupsEl.innerHTML = groupsMarkup(groups);
  }
  const main = document.getElementById("results");
  if (main) main.innerHTML = contentMarkup(list);
  updateStatus(S.view === "history" ? S.history.size : list.length);
  observeCatalogCards();
}

function observeCatalogCards() {
  catalogObserver?.disconnect();
  catalogObserver = null;
  const canLoadSeries = S.view === "series" && !S.selectedSeries;
  const canLoadMovies = S.view === "vod" || S.view === "favs";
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
    }, { rootMargin: "180px 100px" });
    cards.forEach(card => catalogObserver.observe(card));
  } else {
    cards.slice(0, 8).forEach(loadCard);
  }
}

function requestCatalogMetadata(type, key) {
  if (!key) return Promise.resolve(null);
  const map = type === "series" ? S.seriesMetadata : S.movieMetadata;
  const pending = type === "series" ? S.seriesMetadataPending : S.movieMetadataPending;
  if (map.has(key)) return Promise.resolve(map.get(key));
  const requestKey = `${type}:${key}`;
  if (catalogMetadataPromises.has(requestKey)) return catalogMetadataPromises.get(requestKey);

  let resolveRequest;
  const promise = new Promise(resolve => { resolveRequest = resolve; });
  catalogMetadataPromises.set(requestKey, promise);
  pending.add(key);
  catalogMetadataQueue.push({ type, key, requestKey, resolve: resolveRequest });
  processCatalogMetadataQueue();
  return promise;
}

function processCatalogMetadataQueue() {
  while (catalogMetadataActive < 3 && catalogMetadataQueue.length) {
    const item = catalogMetadataQueue.shift();
    catalogMetadataActive++;
    fetchCatalogMetadata(item);
  }
}

async function fetchCatalogMetadata(item) {
  const map = item.type === "series" ? S.seriesMetadata : S.movieMetadata;
  const pending = item.type === "series" ? S.seriesMetadataPending : S.movieMetadataPending;
  try {
    const data = item.type === "series"
      ? await api.seriesMetadata(item.key)
      : await api.metadata(item.key);
    map.set(item.key, data);
    item.resolve(data);
    updatePosterCard(item.type, item.key, data);
  } catch (error) {
    const data = { available: false, message: error?.message || "No se pudo consultar TMDB." };
    map.set(item.key, data);
    item.resolve(data);
  } finally {
    pending.delete(item.key);
    catalogMetadataPromises.delete(item.requestKey);
    catalogMetadataActive--;
    if (item.type === "series" && S.view === "series" && S.selectedSeries === item.key) {
      const selector = activeSelector();
      const scrollY = window.scrollY;
      renderResults();
      if (selector) focusEl(selector);
      window.scrollTo(0, scrollY);
    }
    processCatalogMetadataQueue();
  }
}

function updatePosterCard(type, key, data) {
  if (!data?.available) return;
  const selector = type === "series"
    ? `.poster-card[data-series="${CSS.escape(key)}"]`
    : `.poster-card[data-id="${CSS.escape(key)}"][data-type="vod"]`;
  const card = document.querySelector(selector);
  if (!card) return;

  if (data.poster_url) {
    const artwork = card.querySelector(".poster-artwork");
    let image = artwork?.querySelector("img");
    if (artwork && !image) {
      image = document.createElement("img");
      image.alt = "";
      image.loading = "lazy";
      image.referrerPolicy = "no-referrer";
      image.onload = () => artwork.classList.add("has-image");
      image.onerror = () => { image.remove(); artwork.classList.remove("has-image"); };
      artwork.prepend(image);
    }
    if (image && image.src !== data.poster_url) image.src = data.poster_url;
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

function showBoot(text = "Cargando contenido…") {
  $app.innerHTML = `<div class="boot" role="status" aria-live="polite"><span class="loading-spinner" aria-hidden="true"></span><span>${esc(text)}</span></div>`;
}

function activeSelector() {
  const el = document.activeElement;
  if (!el || !$app.contains(el)) return null;
  const d = el.dataset || {};
  if (d.fav !== undefined) return `[data-fav="${CSS.escape(d.fav)}"]`;
  if (d.id) return `[data-id="${CSS.escape(d.id)}"]`;
  if (d.tab) return `[data-tab="${d.tab}"]`;
  if (d.group) return `[data-group="${CSS.escape(d.group)}"]`;
  if (d.seriesBack !== undefined) return "[data-series-back]";
  if (d.series !== undefined) return `[data-series="${CSS.escape(d.series)}"]`;
  if (d.season !== undefined) return `[data-season="${CSS.escape(d.season)}"]`;
  if (d.action) return `[data-action="${d.action}"]`;
  if (el.classList.contains("search")) return ".search";
  return null;
}

function focusEl(selector, fallback = "[data-focus]") {
  let el = null;
  if (selector) { try { el = document.querySelector(selector); } catch { el = null; } }
  el = el || document.querySelector(fallback) || document.querySelector("[data-focus]");
  el?.focus({ preventScroll: true });
  return !!el;
}

function restoreFocus() {
  const sel = S.lastFocus ? `[data-id="${CSS.escape(S.lastFocus)}"]` : null;
  focusEl(sel, `[data-tab="${S.view}"]`);
}

const player = new MediaPlayer($player, {
  onClose: () => {
    remote.enabled = true; S.playing = null;
    if (S.view === "favs" && S.lastFocus && !S.favs.has(S.lastFocus)) render();
    if (S.view === "history") renderResults();
    restoreFocus();
  },
  onMenu: () => toggleActiveFavorite(),
  onProgress: (channel, position, duration) => saveWatchProgress(channel, position, duration),
  onEnded: (channel, position, duration) => handlePlaybackEnded(channel, position, duration),
  onZap: direction => {
    const list = visible();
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
    S.selectedSeries = null; S.selectedSeason = "all";
    render();
    focusEl(prev ? `[data-series="${CSS.escape(prev)}"]` : "[data-series]");
    return;
  }
  if (S.q) {
    clearTimeout(searchTimer);
    S.q = ""; S.searchExpanded = []; S.searchExpandedQuery = "";
    render(); focusEl(".search");
    return;
  }
  if (S.view !== "live") {
    S.view = "live"; S.group = "Todos"; S.selectedSeries = null; S.selectedSeason = "all";
    render(); focusEl('[data-tab="live"]');
    return;
  }
  if (S.group !== "Todos") {
    S.group = "Todos"; render(); focusEl('[data-group="Todos"]');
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
    const [channels, favs, epg] = await Promise.all([
      api.channels(), api.favorites().catch(() => []), api.epg().catch(() => ({})),
    ]);
    Object.assign(S, { channels, favs: new Set(favs), epg, refreshing: false });
    const sel = activeSelector();
    render();
    if (sel && document.querySelector(sel)) focusEl(sel);
    else focusEl('[data-action="refresh"]');
    setToast(`Listas actualizadas · ${channels.length} canales`);
  } catch (error) {
    S.refreshing = false;
    const btn2 = document.querySelector('[data-action="refresh"]');
    if (btn2) { btn2.disabled = false; btn2.setAttribute("aria-label", "Actualizar listas"); }
    setToast(`No se pudo actualizar: ${error?.message || "error de red"}`);
  }
}

async function toggleActiveFavorite() {
  const id = player.isOpen
    ? S.playing?.id
    : ($info?.open ? S.infoChannel?.id : (document.activeElement?.dataset?.id || document.activeElement?.dataset?.fav));
  if (!id) return;
  await toggleFav(id);
  if ($info?.open && S.infoChannel) updateMovieFavoriteButton($info, S.infoChannel, S.favs);
}

function play(id, { zap = false } = {}) {
  const ch = S.channels.find(c => c.id === id); if (!ch) return;
  const saved = S.history.get(id);
  const resumeAt = saved && !saved.completed ? Number(saved.position) || 0 : 0;
  S.playing = ch; S.lastFocus = id; remote.enabled = false;
  zap ? player.zap(ch, S.epg[id], resumeAt) : player.open(ch, S.epg[id], resumeAt);
}

async function openMovieInfo(channel) {
  if (!$info) { play(channel.id); return; }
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

async function load() {
  showBoot(needsServer() ? "Configura el servidor para continuar…" : "Cargando contenido…");
  try {
    const [channels, favs, epg] = await Promise.all([
      api.channels(), api.favorites().catch(() => []), api.epg().catch(() => ({})),
    ]);
    Object.assign(S, { channels, favs: new Set(favs), epg, refreshing: false });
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
    if (action.dataset.action === "refresh") refreshAll();
    else if (action.dataset.action === "settings") askServer();
    else if (action.dataset.action === "help") askHelp();
    else if (action.dataset.action === "update") openUpdateDialog();
    return;
  }
  const t = e.target.closest("[data-tab],[data-group],[data-id],[data-series],[data-season],[data-series-back],[data-fav]");
  if (!t) return;
  if (t.dataset.historyPlay !== undefined) { play(t.dataset.id); return; }
  if (t.dataset.fav !== undefined) { toggleFav(t.dataset.fav); return; }
  if (t.dataset.tab) {
    S.view = t.dataset.tab; S.group = "Todos"; S.selectedSeries = null; S.selectedSeason = "all";
    S.visibleLimit = S.pageSize;
    render(); focusEl(`[data-tab="${S.view}"]`);
  } else if (t.dataset.group) {
    S.group = t.dataset.group;
    S.visibleLimit = S.pageSize;
    render(); focusEl(`[data-group="${CSS.escape(S.group)}"]`);
  } else if (t.dataset.seriesBack !== undefined) {
    const prev = S.selectedSeries;
    S.selectedSeries = null; S.selectedSeason = "all";
    render(); focusEl(prev ? `[data-series="${CSS.escape(prev)}"]` : "[data-series]");
  } else if (t.dataset.series !== undefined) {
    S.selectedSeries = t.dataset.series; S.selectedSeason = "all";
    render(); focusEl('[data-season="all"]');
    requestCatalogMetadata("series", S.selectedSeries);
  } else if (t.dataset.season !== undefined) {
    S.selectedSeason = t.dataset.season;
    render(); focusEl(`[data-season="${CSS.escape(S.selectedSeason)}"]`);
  } else if (t.dataset.id) {
    const channel = S.channels.find(c => c.id === t.dataset.id);
    if (!channel) return;
    if (channel.type === "vod") openMovieInfo(channel);
    else play(channel.id);
  }
});

$app.addEventListener("input", e => {
  if (!e.target.classList.contains("search")) return;
  S.q = e.target.value;
  S.visibleLimit = S.pageSize;
  const q = S.q.trim();
  if (q !== S.searchExpandedQuery) {
    S.searchExpanded = [];
    S.searchExpandedQuery = "";
  }
  renderResults();
  clearTimeout(searchTimer);
  if (q.length >= 3) {
    searchTimer = setTimeout(async () => {
      try {
        const res = await api.expandSearch(q);
        if (S.q.trim() !== q) return;
        S.searchExpanded = Array.isArray(res?.terms) ? res.terms : [];
        S.searchExpandedQuery = q;
        renderResults();
      } catch {
        // La búsqueda local sigue funcionando aunque falle la expansión en TMDB.
      }
    }, 180);
  }
});

$app.addEventListener("keydown", e => {
  if (e.target.classList.contains("search") && e.key === "Escape") {
    e.preventDefault(); e.stopPropagation();
    clearTimeout(searchTimer);
    S.q = ""; S.searchExpanded = []; S.searchExpandedQuery = "";
    e.target.value = "";
    S.visibleLimit = S.pageSize;
    renderResults();
  }
});

document.addEventListener("click", e => {
  const close = e.target.closest?.("[data-dialog-close]");
  if (close) close.closest("dialog")?.close();
});
for (const dialog of [$setup, $help, $info, $update].filter(Boolean)) {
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
    S.infoChannel = null;
    if (channel && S.view === "favs") {
      renderResults();
      if (S.favs.has(channel.id)) focusEl(`[data-id="${CSS.escape(channel.id)}"]`, '[data-tab="favs"]');
      else focusEl('[data-tab="favs"]');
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
    const atRoot = !player.isOpen && !dialogOpen && !S.selectedSeries && !S.q
      && S.view === "live" && S.group === "Todos";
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
document.addEventListener("visibilitychange", refreshUpdateOnReturn);
window.addEventListener("focus", refreshUpdateOnReturn);
nativeUpdater?.addListener?.("resumed", () => {
  if (!$update?.open) return;
  if (["permission", "available", "ready"].includes(updateState.status)) checkUpdate();
});

// Actualiza la guía cada minuto sin robar el foco.
setInterval(async () => {
  if (player.isOpen || document.hidden || !S.channels.length || S.refreshing) return;
  if (document.activeElement?.tagName === "INPUT" || document.querySelector("dialog[open]")) return;
  const sel = activeSelector();
  const epg = await api.epg().catch(() => null);
  if (!epg) return;
  S.epg = epg;
  render();
  if (sel) { try { document.querySelector(sel)?.focus({ preventScroll: true }); } catch { /* foco anterior ya no existe */ } }
}, 60000);

if ("serviceWorker" in navigator && location.protocol.startsWith("http") && !window.Capacitor?.isNativePlatform?.())
  navigator.serviceWorker.register("sw.js?v=34")
    .then(registration => registration.update())
    .catch(error => console.error("No se pudo actualizar el service worker", error));

if (needsServer()) {
  showBoot("Configura el servidor para continuar…");
  askServer();
} else {
  load();
}
