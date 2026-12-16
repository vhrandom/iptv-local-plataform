import { api, getBase, setBase, needsServer } from "./services/api.js?v=8";
import { ChannelGrid, esc, fold } from "./components/ChannelGrid.js?v=8";
import { SeriesBrowser } from "./components/SeriesBrowser.js?v=8";
import { EpgGuide } from "./components/EpgGuide.js?v=8";
import { MediaPlayer } from "./components/MediaPlayer.js?v=8";
import { RemoteFocus } from "./components/RemoteFocus.js?v=8";
import { renderMovieInfo, renderMovieLoading, updateMovieFavoriteButton } from "./components/MovieInfo.js?v=8";

const S = {
  channels: [], favs: new Set(), epg: {}, view: "live", group: "Todos", q: "",
  playing: null, lastFocus: null, selectedSeries: null, selectedSeason: "all",
  infoChannel: null, refreshing: false,
};
const TABS = [["live", "En vivo"], ["vod", "Películas"], ["series", "Series"], ["guide", "Guía"], ["favs", "Favoritos"]];
const ICONS = {
  refresh: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg>',
  settings: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h10m4 0h2M4 17h2m4 0h10M14 4v6M8 14v6"/></svg>',
  help: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 9a2.5 2.5 0 1 1 4.3 1.7c-.9.8-1.8 1.2-1.8 2.8M12 17.5h.01"/></svg>',
};

const $app = document.getElementById("app");
const $player = document.getElementById("player");
const $setup = document.getElementById("setup");
const $help = document.getElementById("help");
const $info = document.getElementById("infoDialog");
let searchTimer = null, statusTimer = null, infoRequestId = 0;

function matchesView(c) {
  if (S.view === "vod") return c.type === "vod";
  if (S.view === "series") return c.type === "series";
  if (S.view === "favs") return S.favs.has(c.id);
  if (S.view === "guide") return c.type !== "vod" && c.type !== "series";
  return c.type !== "vod" && c.type !== "series";
}

function baseViewChannels() {
  const q = fold(S.q.trim());
  return S.channels.filter(c =>
    matchesView(c) &&
    (!q || fold([c.name, c.series, c.episode_title, c.group].join(" ")).includes(q))
  );
}

function visible() {
  const base = baseViewChannels();
  return base.filter(c => S.view === "series" || S.view === "guide" || S.group === "Todos" || c.group === S.group);
}

function groupsFor(base) {
  if (S.view === "series" || S.view === "guide") return [];
  return ["Todos", ...new Set(base.map(c => c.group))];
}

function groupsMarkup(groups) {
  return groups.map(g =>
    `<button type="button" class="chip" data-focus data-group="${esc(g)}" aria-pressed="${S.group === g}">${esc(g)}</button>`
  ).join("");
}

function contentMarkup(list) {
  if (S.view === "guide") return EpgGuide(list, S.epg, S.favs);
  if (S.view === "series") return SeriesBrowser(list, S);
  return ChannelGrid(list, S);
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

function render() {
  const base = baseViewChannels();
  const list = visible();
  const groups = groupsFor(base);
  $app.innerHTML = `
    <header class="top">
      <span class="brand">IPTV Local</span>
      <nav class="tabs" role="tablist" aria-label="Secciones">
        ${TABS.map(([k, l]) => `<button type="button" role="tab" class="tab" data-focus data-tab="${k}" aria-selected="${S.view === k}" aria-controls="results">${l}</button>`).join("")}
      </nav>
      <div class="top-actions">
        <input class="search" data-focus type="search" placeholder="Buscar canales, películas o series" value="${esc(S.q)}" aria-label="Buscar contenido" autocomplete="off">
        <button type="button" class="icon-btn" data-focus data-action="refresh" aria-label="${S.refreshing ? "Actualizando listas…" : "Actualizar listas"}" ${S.refreshing ? "disabled" : ""}>${ICONS.refresh}</button>
        <button type="button" class="icon-btn" data-focus data-action="settings" aria-label="Configurar servidor">${ICONS.settings}</button>
        <button type="button" class="icon-btn" data-focus data-action="help" aria-label="Ayuda de controles">${ICONS.help}</button>
      </div>
    </header>
    <nav id="groups" class="groups" aria-label="Categorías" ${groups.length ? "" : "hidden"}>${groupsMarkup(groups)}</nav>
    <main id="results" role="tabpanel">${contentMarkup(list)}</main>
    <div id="live-status" class="sr-only" role="status" aria-live="polite"></div>
    <div id="toast" class="toast" role="status" aria-live="polite" hidden></div>`;
  updateStatus(list.length);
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
  updateStatus(list.length);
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
    restoreFocus();
  },
  onMenu: () => toggleActiveFavorite(),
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
    S.q = ""; render(); focusEl(".search");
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
  S.playing = ch; S.lastFocus = id; remote.enabled = false;
  zap ? player.zap(ch, S.epg[id]) : player.open(ch, S.epg[id]);
}

async function openMovieInfo(channel) {
  if (!$info) { play(channel.id); return; }
  S.infoChannel = channel;
  const requestId = ++infoRequestId;
  $info.innerHTML = renderMovieLoading(channel, S.favs);
  if (!$info.open) $info.showModal();
  $info.querySelector("[data-info-play]")?.focus({ preventScroll: true });
  try {
    const data = await api.metadata(channel.id);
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
  const action = e.target.closest("[data-action]");
  if (action) {
    if (action.dataset.action === "refresh") refreshAll();
    else if (action.dataset.action === "settings") askServer();
    else if (action.dataset.action === "help") askHelp();
    return;
  }
  const t = e.target.closest("[data-tab],[data-group],[data-id],[data-series],[data-season],[data-series-back],[data-fav]");
  if (!t) return;
  if (t.dataset.fav !== undefined) { toggleFav(t.dataset.fav); return; }
  if (t.dataset.tab) {
    S.view = t.dataset.tab; S.group = "Todos"; S.selectedSeries = null; S.selectedSeason = "all";
    render(); focusEl(`[data-tab="${S.view}"]`);
  } else if (t.dataset.group) {
    S.group = t.dataset.group;
    render(); focusEl(`[data-group="${CSS.escape(S.group)}"]`);
  } else if (t.dataset.seriesBack !== undefined) {
    const prev = S.selectedSeries;
    S.selectedSeries = null; S.selectedSeason = "all";
    render(); focusEl(prev ? `[data-series="${CSS.escape(prev)}"]` : "[data-series]");
  } else if (t.dataset.series !== undefined) {
    S.selectedSeries = t.dataset.series; S.selectedSeason = "all";
    render(); focusEl('[data-season="all"]');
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
  clearTimeout(searchTimer);
  searchTimer = setTimeout(renderResults, 120);
});

$app.addEventListener("keydown", e => {
  if (e.target.classList.contains("search") && e.key === "Escape") {
    e.preventDefault(); e.stopPropagation();
    S.q = ""; e.target.value = "";
    renderResults();
  }
});

document.addEventListener("click", e => {
  const close = e.target.closest?.("[data-dialog-close]");
  if (close) close.closest("dialog")?.close();
});
for (const dialog of [$setup, $help, $info].filter(Boolean)) {
  dialog.addEventListener("click", e => {
    if (e.target !== dialog) return;
    if (dialog === $setup && needsServer()) return;
    dialog.close();
  });
  dialog.addEventListener("cancel", e => {
    if (dialog === $setup && needsServer()) e.preventDefault();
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
}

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
  navigator.serviceWorker.register("sw.js?v=8")
    .then(registration => registration.update())
    .catch(error => console.error("No se pudo actualizar el service worker", error));

if (needsServer()) {
  showBoot("Configura el servidor para continuar…");
  askServer();
} else {
  load();
}
