import { api } from "../services/api.js?v=49";
import { esc } from "./ChannelGrid.js?v=49";

const ICONS = {
  back: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>',
  play: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m8 5 12 7-12 7z" fill="currentColor" stroke="none"/></svg>',
  pause: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14M16 5v14"/></svg>',
  rewind: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 4v6h6"/><path d="M3.9 15a9 9 0 1 0 2-9.4L3.5 10"/><text x="12.4" y="15.2" text-anchor="middle" font-size="6.6" font-weight="700" fill="currentColor" stroke="none">10</text></svg>',
  forward: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 4v6h-6"/><path d="M20.1 15a9 9 0 1 1-2-9.4l2.4 4.4"/><text x="11.6" y="15.2" text-anchor="middle" font-size="6.6" font-weight="700" fill="currentColor" stroke="none">10</text></svg>',
  volume: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/></svg>',
  muted: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4zM16 9l5 6m0-6-5 6"/></svg>',
  fullscreen: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m13-5v3a2 2 0 0 1-2 2h-3"/></svg>',
};

const DIRS = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
  37: [-1, 0], 39: [1, 0], 38: [0, -1], 40: [0, 1],
};

export class MediaPlayer {
  constructor(el, { onClose, onZap, onMenu, onProgress, onEnded } = {}) {
    this.el = el; this.onClose = onClose; this.onZap = onZap; this.onMenu = onMenu;
    this.onProgress = onProgress; this.onEnded = onEnded;
    this.lastProgressAt = 0; this.resumePositionSeconds = 0;
    this.hls = null; this.hideTimer = null; this.retryTimer = null; this.statusTimer = null;
    this.retries = 0; this.isLoading = false; this.currentSrc = ""; this.currentOriginalUrl = "";
    this.nativeActive = false;
    this.loadRequest = 0;
    // Se registra una sola vez: el elemento #player es persistente entre canales.
    document.addEventListener("keydown", e => this.#handleKey(e));
    window.addEventListener("pagehide", () => this.#destroyHls(), { once: true });

    const nativePlayer = window.Capacitor?.Plugins?.NativePlayer;
    nativePlayer?.addListener?.("playerClosed", () => {
      if (this.nativeActive) { this.nativeActive = false; this.close(); }
      else if (this.isOpen) this.close();
    });
    nativePlayer?.addListener?.("zap", ev => {
      if (!this.nativeActive) return;
      const dir = String(ev?.direction || "next") === "prev" ? -1 : 1;
      this.onZap?.(dir);
    });
    nativePlayer?.addListener?.("playbackProgress", ev => {
      if (!this.nativeActive || !this.channel || (ev?.channelId && ev.channelId !== this.channel.id)) return;
      this.onProgress?.(this.channel, Number(ev.positionMs) / 1000, Number(ev.durationMs) / 1000);
    });
    nativePlayer?.addListener?.("playbackEnded", ev => {
      if (!this.nativeActive || !this.channel || (ev?.channelId && ev.channelId !== this.channel.id)) return;
      this.onEnded?.(this.channel, Number(ev.positionMs) / 1000, Number(ev.durationMs) / 1000);
    });
  }
  get isOpen() { return !this.el.hidden; }

  open(channel, info, resumePositionSeconds = 0) {
    this.channel = channel; this.retries = 0;
    this.resumePositionSeconds = Math.max(0, Number(resumePositionSeconds) || 0);
    this.lastProgressAt = 0;
    clearTimeout(this.hideTimer); clearTimeout(this.retryTimer); clearTimeout(this.statusTimer);
    this.hideTimer = this.retryTimer = this.statusTimer = null;
    this.isLoading = false;
    const title = channel.type === "series" && channel.series
      ? `${channel.series} · ${channel.name}`
      : channel.name;
    const badge = channel.type === "series"
      ? "SERIE"
      : channel.type === "vod" ? "VOD" : "EN VIVO";
    const episodeInfo = channel.type === "series"
      && channel.season != null
      && channel.episode != null
      ? `Temporada ${channel.season} · Capítulo ${channel.episode}`
      : channel.group;
    const app = document.getElementById("app");
    if (app) { app.inert = true; app.setAttribute("aria-hidden", "true"); }
    document.body.classList.remove("native-player-open");
    document.body.classList.add("player-open");
    this.el.classList.remove("has-error", "is-loading");
    this.el.hidden = false;
    this.el.innerHTML = `<video autoplay playsinline preload="metadata"></video>
      <div class="player-ui">
        <div class="player-controls" aria-label="Controles del reproductor">
          <header class="player-topbar">
            <button type="button" class="control-btn home-btn" data-action="home" data-focus aria-label="Volver a la página principal">${ICONS.back}<span>Inicio</span></button>
            <div class="player-heading">
              <div class="player-title-line"><h3>${esc(title)}</h3><span class="live-badge">${badge}</span></div>
              <p>${esc(info?.now?.title || episodeInfo || "")}</p>
            </div>
          </header>
          <div class="transport-controls">
            <button type="button" class="control-btn transport-btn" data-action="back" data-focus aria-label="Retroceder 10 segundos">${ICONS.rewind}</button>
            <button type="button" class="control-btn transport-btn play-btn" data-action="play" data-focus aria-label="Pausar">${ICONS.pause}</button>
            <button type="button" class="control-btn transport-btn" data-action="forward" data-focus aria-label="Adelantar 10 segundos">${ICONS.forward}</button>
          </div>
          <div class="control-dock">
            <div class="seek-row">
              <span class="time-current">0:00</span>
              <input class="seek" data-focus type="range" min="0" max="0" value="0" step="1" aria-label="Posición">
              <span class="time-duration">--:--</span>
            </div>
            <div class="control-row">
              <div class="volume-control">
                <button type="button" class="control-btn" data-action="volume" data-focus aria-label="Silenciar">${ICONS.volume}</button>
                <input class="volume" data-focus type="range" min="0" max="1" value="1" step="0.05" aria-label="Volumen">
              </div>
              <div class="track-controls">
                <label class="track-control subtitle-control">Subtítulos
                  <select data-focus class="subtitles" aria-label="Subtítulos"><option value="off">Desactivados</option></select>
                </label>
                <label class="track-control quality-control" hidden>Calidad
                  <select data-focus class="quality" aria-label="Calidad"><option value="-1">Automática</option></select>
                </label>
                <button type="button" class="control-btn fullscreen-btn" data-action="fullscreen" data-focus aria-label="Pantalla completa">${ICONS.fullscreen}<span>Pantalla completa</span></button>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div class="player-status" role="status" aria-live="polite" hidden>
        <span class="loading-spinner" aria-hidden="true"></span>
        <span class="status-text"></span>
      </div>
      <div class="msg" role="alert" hidden></div>`;
    this.video = this.el.querySelector("video");
    this.el.tabIndex = -1;
    this.el.onclick = e => {
      this.#flashHud();
      if (!(e.target instanceof Element && e.target.closest("[data-focus]"))) this.#ensureFocus();
    };
    this.el.onpointermove = () => this.#flashHud();
    this.el.onpointerdown = () => this.#flashHud();
    this.#bindControls();

    const nativePlayer = window.Capacitor?.Plugins?.NativePlayer;
    if (window.Capacitor?.isNativePlatform?.() && nativePlayer?.play) {
      this.#clearStatus();
      this.el.hidden = true;
      this.el.innerHTML = "";
      this.nativeActive = true;
      // En Android nativo el diálogo del reproductor está fuera del WebView:
      // ocultamos por completo el catálogo/menús del DOM para no mantener
      // composiciones WebView detrás mientras se decodifica video.
      document.body.classList.remove("player-open");
      document.body.classList.add("native-player-open");
      const app = document.getElementById("app");
      if (app) { app.inert = true; app.setAttribute("aria-hidden", "true"); }
      nativePlayer.play({
        url: channel.url, title,
        live: channel.type === "live",
        id: channel.id,
      }).catch(error => {
        this.nativeActive = false;
        document.body.classList.remove("native-player-open");
        this.close();
        window.dispatchEvent(new CustomEvent("iptv-player-error", {
          detail: error?.message || "No se pudo abrir el reproductor nativo.",
        }));
      });
      return;
    }

    this.#setLoading(channel.type === "vod" || channel.type === "series" ? "Cargando video…" : "Cargando canal…");
    this.el.querySelector('[data-action="play"]')?.focus();
    this.#resolveAndLoad(channel);
    this.#flashHud();
  }

  #handleKey(e) {
    if (!this.isOpen || this.nativeActive) return;
    if (["Escape", "Backspace", "GoBack", "BrowserBack", "Back"].includes(e.key) || e.keyCode === 4 || e.keyCode === 27) {
      return;
    }
    const ui = this.el.querySelector(".player-ui");
    const hidden = !!ui?.classList.contains("hide");
    const zapDir = {
      ChannelUp: -1, ChannelDown: 1, PageUp: -1, PageDown: 1,
      33: -1, 34: 1, 166: -1, 167: 1,
    }[e.key] ?? { 33: -1, 34: 1, 166: -1, 167: 1 }[e.keyCode];
    if (zapDir) {
      e.preventDefault();
      this.#flashHud();
      this.onZap?.(zapDir);
      return;
    }
    if (hidden && (e.key === "ArrowUp" || e.key === "ArrowDown" || e.keyCode === 38 || e.keyCode === 40)) {
      e.preventDefault();
      this.#flashHud();
      this.onZap?.(e.key === "ArrowUp" || e.keyCode === 38 ? -1 : 1);
      return;
    }
    if (e.key === "ContextMenu" || e.key === "Apps" || e.key === "f" || e.key === "F" || e.keyCode === 82) {
      e.preventDefault();
      this.onMenu?.();
      return;
    }
    const dir = DIRS[e.key] || DIRS[e.keyCode];
    const isActivate = e.key === "Enter" || e.key === " " || e.keyCode === 13;
    if (hidden && (dir || isActivate)) {
      e.preventDefault();
      this.#flashHud();
      this.#ensureFocus();
      return;
    }
    this.#flashHud();
    if (!this.#hasControlFocus() && (dir || isActivate)) {
      e.preventDefault();
      this.#ensureFocus();
      return;
    }
    this.#navigateControls(e);
  }

  #hasControlFocus() {
    const active = document.activeElement;
    return active instanceof Element && this.el.contains(active) && active.matches("[data-focus]:not(:disabled)");
  }

  #ensureFocus() {
    if (!this.isOpen || this.nativeActive || this.#hasControlFocus()) return;
    const retry = this.el.querySelector(".msg:not([hidden]) [data-focus]:not(:disabled)");
    const target = retry || this.el.querySelector('[data-action="play"]:not(:disabled)') || this.el.querySelector("[data-focus]:not(:disabled)");
    target?.focus({ preventScroll: true });
  }

  #navigateControls(e) {
    const target = e.target instanceof Element && this.el.contains(e.target) && e.target.matches("[data-focus]")
      ? e.target
      : document.activeElement;
    if (!(target instanceof Element) || !this.el.contains(target) || !target.matches?.("[data-focus]")) return;
    const dir = DIRS[e.key] || DIRS[e.keyCode];
    if (!dir) return;

    if (target.matches('input[type="range"]')) {
      if (dir[0]) {
        e.preventDefault();
        const min = Number(target.min || 0), max = Number(target.max || 0), step = Number(target.step || 1);
        const value = Math.min(max, Math.max(min, Number(target.value) + dir[0] * step));
        if (value !== Number(target.value)) {
          target.value = String(value);
          target.dispatchEvent(new Event("input", { bubbles: true }));
        }
        return;
      }
    } else if (target.matches("select")) {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); return; }
      if (dir[1]) {
        e.preventDefault();
        const index = target.selectedIndex + (dir[1] < 0 ? -1 : 1);
        const next = Math.max(0, Math.min(target.options.length - 1, index));
        if (next !== target.selectedIndex) {
          target.selectedIndex = next;
          target.dispatchEvent(new Event("change", { bubbles: true }));
        }
        return;
      }
    }

    const current = target.getBoundingClientRect();
    const center = [current.left + current.width / 2, current.top + current.height / 2];
    const next = [...this.el.querySelectorAll("[data-focus]:not(:disabled)")]
      .filter(el => el !== target && el.getClientRects().length)
      .map(el => {
        const rect = el.getBoundingClientRect(), dx = rect.left + rect.width / 2 - center[0], dy = rect.top + rect.height / 2 - center[1];
        return { el, along: dir[0] ? dx * dir[0] : dy * dir[1], across: dir[0] ? Math.abs(dy) : Math.abs(dx) };
      })
      .filter(item => item.along > 4)
      .sort((a, b) => a.along + a.across * 2.5 - (b.along + b.across * 2.5))[0];
    if (next) { e.preventDefault(); next.el.focus(); }
  }

  #bindControls() {
    const v = this.video;
    this.el.querySelector('[data-action="home"]').onclick = () => this.close();
    this.el.querySelector('[data-action="play"]').onclick = () => {
      if (this.isLoading) return;
      if (v.paused) {
        this.#clearStatus();
        this.#requestPlay();
      } else v.pause();
    };
    this.el.querySelector('[data-action="back"]').onclick = () => this.#seekBy(-10);
    this.el.querySelector('[data-action="forward"]').onclick = () => this.#seekBy(10);
    this.el.querySelector('[data-action="volume"]').onclick = () => {
      if (v.muted || v.volume === 0) {
        v.muted = false;
        if (v.volume === 0) v.volume = 1;
      } else v.muted = true;
    };
    this.el.querySelector('[data-action="fullscreen"]').onclick = () => {
      if (document.fullscreenElement) document.exitFullscreen();
      else this.el.requestFullscreen?.();
    };
    this.el.querySelector(".seek").oninput = e => {
      if (Number.isFinite(v.duration)) v.currentTime = Number(e.target.value);
      else if (v.seekable.length) v.currentTime = v.seekable.start(0) + Number(e.target.value);
    };
    this.el.querySelector(".volume").oninput = e => {
      const value = Number(e.target.value);
      if (value > 0) v.muted = false;
      v.volume = value;
    };
    this.el.querySelector(".subtitles").onchange = e => this.#selectSubtitle(e.target.value);
    this.el.querySelector(".quality").onchange = e => { if (this.hls) this.hls.currentLevel = Number(e.target.value); };
    for (const event of ["play", "pause", "timeupdate", "durationchange", "progress", "volumechange", "loadedmetadata"]) {
      v.addEventListener(event, () => this.#updateControls());
    }
    v.addEventListener("timeupdate", () => this.#reportProgress());
    v.addEventListener("loadedmetadata", () => {
      const target = this.resumePositionSeconds;
      if (target > 5 && Number.isFinite(v.duration) && v.duration > 0) {
        if (target < v.duration - 15) {
          try { v.currentTime = target; } catch { /* el formato puede no permitir búsqueda */ }
        }
        this.resumePositionSeconds = 0;
      }
    });
    v.addEventListener("ended", () => {
      const position = Number(v.currentTime) || 0;
      const duration = Number(v.duration) || 0;
      this.#reportProgress(true);
      this.onEnded?.(this.channel, position, duration);
    });
    v.addEventListener("playing", () => this.#clearStatus());
    v.addEventListener("waiting", () => this.#setLoading("Cargando…"));
    v.addEventListener("stalled", () => this.#setLoading("Reconectando…"));
    v.addEventListener("error", () => {
      const mediaError = v.error;
      const errors = {
        1: "La carga del video fue interrumpida.",
        2: "Falló la conexión durante la carga del video.",
        3: "El navegador no pudo decodificar el video o el audio.",
        4: "El navegador no reconoce el formato o códec del archivo.",
      };
      console.error("MediaPlayer error", mediaError, v.currentSrc);
      this.#showError(errors[mediaError?.code] || "No se pudo reproducir este video.");
    });
    v.textTracks?.addEventListener?.("addtrack", () => this.#updateSubtitleOptions());
    v.addEventListener("loadedmetadata", () => this.#updateSubtitleOptions());
  }

  async #resolveAndLoad(channel) {
    this.loadRequest = (this.loadRequest || 0) + 1;
    this.#setLoading(channel.type === "vod" || channel.type === "series" ? "Cargando video…" : "Cargando canal…");
    this.#load(api.streamUrl(channel.url), channel.url);
  }

  #load(src, originalUrl = "") {
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.currentSrc = src;
    this.currentOriginalUrl = originalUrl;
    this.#destroyHls();
    const v = this.video;
    if (!v) return;
    const hlsUrl = /\.(?:m3u8?|m3u)(?:$|[?#])/i.test(originalUrl);
    if (hlsUrl && window.Hls?.isSupported()) {
      this.hls = new Hls({ lowLatencyMode: true, maxBufferLength: 20 });
      this.hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => this.#updateSubtitleOptions());
      this.hls.on(Hls.Events.MANIFEST_PARSED, () => this.#updateQualityOptions());
      this.hls.on(Hls.Events.LEVELS_UPDATED, () => this.#updateQualityOptions());
      this.hls.on(Hls.Events.ERROR, (_, d) => {
        if (!d.fatal) return;
        if (d.type === Hls.ErrorTypes.NETWORK_ERROR && this.retries++ < 3) {
          const retry = this.retries;
          clearTimeout(this.retryTimer);
          this.#setLoading(`Reconectando… (${retry}/3)`);
          this.retryTimer = setTimeout(() => this.hls?.startLoad(), 1500 * retry);
        } else if (d.type === Hls.ErrorTypes.MEDIA_ERROR && this.retries++ < 3) {
          this.#setLoading(`Recuperando reproducción… (${this.retries}/3)`);
          this.hls.recoverMediaError();
        } else this.#showError("No se pudo reproducir este canal. Pulsa Reintentar o usa Inicio para volver.");
      });
      this.hls.on(Hls.Events.FRAG_LOADED, () => { this.retries = 0; });
      this.hls.loadSource(src); this.hls.attachMedia(v);
    } else if (hlsUrl && v.canPlayType("application/vnd.apple.mpegurl")) {
      v.src = src;
    } else if (hlsUrl) {
      this.#showError("Este navegador no soporta HLS. Pulsa Reintentar o usa Inicio para volver.");
      return;
    } else { v.src = src; v.load?.(); }
    this.#requestPlay();
  }

  #requestPlay() {
    const video = this.video;
    const play = video?.play();
    if (!play?.catch) return;
    play.catch(error => {
      if (!this.isOpen || this.video !== video || this.el.classList.contains("has-error")) return;
      console.warn("MediaPlayer play() rejected", error);
      if (error.name === "NotAllowedError") {
        this.#showPlaybackNotice("El navegador bloqueó el inicio automático. Pulsa Reproducir para iniciar el video.");
      } else if (error.name === "AbortError" && video.paused) {
        this.#showPlaybackNotice("La reproducción se interrumpió antes de iniciar. Pulsa Reproducir para intentarlo de nuevo.");
      } else if (error.name !== "AbortError") {
        this.#showPlaybackNotice(`No se pudo iniciar la reproducción (${error.name || "error"}).`);
      }
    });
  }

  #showPlaybackNotice(text) {
    this.isLoading = false;
    clearTimeout(this.statusTimer);
    this.statusTimer = null;
    this.el.classList.remove("is-loading", "has-error");
    const status = this.el.querySelector(".player-status");
    const message = this.el.querySelector(".msg");
    if (status) status.hidden = true;
    if (message) {
      message.hidden = false;
      message.textContent = text;
    }
    this.#flashHud();
  }

  #setLoading(text) {
    const wasLoading = this.isLoading;
    this.isLoading = true;
    const status = this.el.querySelector(".player-status");
    const message = this.el.querySelector(".msg");
    const hadFocus = !!message?.contains(document.activeElement);
    this.el.classList.remove("has-error");
    this.el.classList.add("is-loading");
    if (status) {
      status.hidden = false;
      status.querySelector(".status-text").textContent = text;
    }
    if (message) {
      message.hidden = true;
      message.replaceChildren();
    }
    if (hadFocus) this.el.querySelector('[data-action="play"]')?.focus({ preventScroll: true });
    if (!wasLoading) {
      clearTimeout(this.statusTimer);
      this.statusTimer = setTimeout(() => {
        this.#showError("El video no comenzó a reproducirse. Comprueba la conexión o el formato y pulsa Reintentar.");
      }, 30000);
    }
    this.#flashHud();
  }

  #showError(text) {
    this.isLoading = false;
    clearTimeout(this.statusTimer);
    clearTimeout(this.retryTimer);
    this.statusTimer = this.retryTimer = null;
    this.hls?.stopLoad();
    this.video?.pause();
    const status = this.el.querySelector(".player-status");
    const message = this.el.querySelector(".msg");
    this.el.classList.remove("is-loading");
    this.el.classList.add("has-error");
    if (status) status.hidden = true;
    if (message) {
      message.hidden = false;
      const textEl = document.createElement("span");
      textEl.textContent = text;
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "btn primary retry-btn";
      retry.dataset.focus = "";
      retry.dataset.action = "retry";
      retry.textContent = "Reintentar";
      retry.addEventListener("click", () => {
        this.retries = 0;
        this.#setLoading("Reintentando…");
        this.el.querySelector('[data-action="play"]')?.focus({ preventScroll: true });
        this.#load(this.currentSrc, this.currentOriginalUrl);
      });
      message.replaceChildren(textEl, retry);
      retry.focus({ preventScroll: true });
    }
    this.#flashHud();
  }

  #clearStatus() {
    this.isLoading = false;
    clearTimeout(this.statusTimer);
    this.statusTimer = null;
    const status = this.el.querySelector(".player-status");
    const message = this.el.querySelector(".msg");
    const hadFocus = !!message?.contains(document.activeElement);
    this.el.classList.remove("is-loading", "has-error");
    if (status) status.hidden = true;
    if (message) {
      message.hidden = true;
      message.replaceChildren();
    }
    if (hadFocus) this.el.querySelector('[data-action="play"]')?.focus({ preventScroll: true });
    this.#flashHud();
  }

  #seekBy(seconds) {
    const v = this.video;
    if (Number.isFinite(v.duration)) {
      v.currentTime = Math.max(0, Math.min(v.duration, v.currentTime + seconds));
    } else if (v.seekable.length) {
      const start = v.seekable.start(0), end = v.seekable.end(v.seekable.length - 1);
      v.currentTime = Math.max(start, Math.min(end, v.currentTime + seconds));
    }
  }

  #reportProgress(force = false) {
    if (this.nativeActive || !this.channel || !["series", "vod"].includes(this.channel.type) || !this.video?.isConnected) return;
    const now = Date.now();
    if (!force && now - this.lastProgressAt < 5000) return;
    const position = Number(this.video.currentTime);
    if (!Number.isFinite(position)) return;
    const duration = Number.isFinite(this.video.duration) ? this.video.duration : 0;
    this.lastProgressAt = now;
    this.onProgress?.(this.channel, position, duration);
  }

  #updateControls() {
    if (!this.video || !this.el.querySelector(".seek")) return;
    const v = this.video, seek = this.el.querySelector(".seek");
    const nativeDuration = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : null;
    const isFiniteType = this.channel?.type === "vod" || this.channel?.type === "series";
    const finiteDuration = nativeDuration;
    const finite = !!finiteDuration;
    const seekable = finite || (!isFiniteType && v.seekable.length > 0);
    const start = finite ? 0 : (v.seekable.length ? v.seekable.start(0) : 0);
    const end = finite ? finiteDuration : (v.seekable.length ? v.seekable.end(v.seekable.length - 1) : 0);
    const backBtn = this.el.querySelector('[data-action="back"]');
    const forwardBtn = this.el.querySelector('[data-action="forward"]');
    if (!seekable && (document.activeElement === seek || document.activeElement === backBtn || document.activeElement === forwardBtn)) {
      this.el.querySelector('[data-action="play"]')?.focus({ preventScroll: true });
    }
    seek.disabled = !seekable;
    backBtn.disabled = !seekable;
    forwardBtn.disabled = !seekable;
    seek.max = seekable ? Math.max(0, end - start) : 0;
    if (isFiniteType && !finite) {
      if (document.activeElement === seek || document.activeElement === backBtn || document.activeElement === forwardBtn) {
        this.el.querySelector('[data-action="play"]')?.focus({ preventScroll: true });
      }
      seek.value = 0;
      seek.disabled = true;
      backBtn.disabled = true;
      forwardBtn.disabled = true;
    } else {
      seek.value = seekable ? Math.max(0, v.currentTime - start) : 0;
    }
    const seekMax = Number(seek.max) || 0;
    const seekPct = seekable && seekMax > 0
      ? Math.max(0, Math.min(100, (Number(seek.value) / seekMax) * 100))
      : 0;
    seek.style.setProperty("--progress", `${seekPct.toFixed(1)}%`);
    const elapsed = isFiniteType && !finite ? v.currentTime : (v.currentTime - start);
    this.el.querySelector(".time-current").textContent = this.#formatTime(elapsed);
    this.el.querySelector(".time-duration").textContent = finite
      ? this.#formatTime(finiteDuration)
      : (isFiniteType ? "--:--" : (seekable ? "EN VIVO" : "--:--"));
    const play = this.el.querySelector('[data-action="play"]');
    const playState = v.paused ? "paused" : "playing";
    if (play.dataset.state !== playState) {
      play.dataset.state = playState;
      play.innerHTML = v.paused ? ICONS.play : ICONS.pause;
      play.setAttribute("aria-label", v.paused ? "Reproducir" : "Pausar");
    }
    const volume = this.el.querySelector(".volume");
    const volumeValue = String(v.muted ? 0 : v.volume);
    if (volume.value !== volumeValue) volume.value = volumeValue;
    const volumeButton = this.el.querySelector('[data-action="volume"]');
    const volumeState = v.muted || v.volume === 0 ? "muted" : "on";
    if (volumeButton.dataset.state !== volumeState) {
      volumeButton.dataset.state = volumeState;
      volumeButton.innerHTML = volumeState === "muted" ? ICONS.muted : ICONS.volume;
      volumeButton.setAttribute("aria-label", volumeState === "muted" ? "Activar sonido" : "Silenciar");
    }
  }

  #formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
    const total = Math.floor(seconds), hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60), remainder = total % 60;
    return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}` : `${minutes}:${String(remainder).padStart(2, "0")}`;
  }

  #updateSubtitleOptions() {
    const select = this.el.querySelector(".subtitles");
    if (!select) return;
    const selected = select.value;
    const tracks = this.hls?.subtitleTracks || [];
    const nativeTracks = [...(this.video.textTracks || [])]
      .map((track, index) => ({ track, index }))
      .filter(({ track }) => !track.kind || track.kind === "subtitles" || track.kind === "captions");
    select.replaceChildren(new Option("Desactivados", "off"));
    tracks.forEach((track, i) => select.add(new Option(track.name || track.lang || `Subtítulo ${i + 1}`, `hls:${i}`)));
    nativeTracks.forEach(({ track, index }, i) => select.add(new Option(track.label || track.language || `Subtítulo ${i + 1}`, `native:${index}`)));
    if ([...select.options].some(option => option.value === selected)) select.value = selected;
    else select.value = "off";
  }

  #selectSubtitle(value) {
    if (!this.video) return;
    for (const track of this.video.textTracks || []) track.mode = "disabled";
    if (this.hls) this.hls.subtitleTrack = value.startsWith("hls:") ? Number(value.slice(4)) : -1;
    if (value.startsWith("native:")) {
      const track = this.video.textTracks[Number(value.slice(7))];
      if (track) track.mode = "showing";
    }
  }

  #updateQualityOptions() {
    const control = this.el.querySelector(".quality-control"), select = this.el.querySelector(".quality");
    const levels = this.hls?.levels || [];
    if (!control || !select) return;
    control.hidden = levels.length < 2;
    const selected = select.value;
    select.replaceChildren(new Option("Automática", "-1"));
    levels.forEach((level, i) => {
      const label = level.height ? `${level.height}p` : `${Math.round((level.bitrate || 0) / 1000)} kbps`;
      select.add(new Option(label, String(i)));
    });
    if ([...select.options].some(option => option.value === selected)) select.value = selected;
  }

  #flashHud() {
    const ui = this.el.querySelector(".player-ui"); if (!ui) return;
    const wasHidden = ui.classList.contains("hide");
    ui.classList.remove("hide"); clearTimeout(this.hideTimer);
    if (wasHidden || !this.#hasControlFocus()) this.#ensureFocus();
    this.hideTimer = setTimeout(() => {
      if (!this.isOpen || this.isLoading) return;
      if (this.el.querySelector(".msg:not([hidden])")) return;
      ui.classList.add("hide");
    }, 4000);
  }

  // Cambia el título mostrado (zapping) sin cerrar el reproductor.
  zap(channel, info, resumePositionSeconds = 0) { this.#flashHud(); this.open(channel, info, resumePositionSeconds); }

  close() {
    if (!this.nativeActive) this.#reportProgress(true);
    this.nativeActive = false;
    const nativePlayer = window.Capacitor?.Plugins?.NativePlayer;
    if (window.Capacitor?.isNativePlatform?.() && nativePlayer?.close) {
      nativePlayer.close().catch(() => {});
    }
    clearTimeout(this.hideTimer); clearTimeout(this.retryTimer); clearTimeout(this.statusTimer);
    this.hideTimer = this.retryTimer = this.statusTimer = null; this.isLoading = false;
    this.el.classList.remove("is-loading", "has-error");
    this.#destroyHls();
    this.el.onclick = this.el.onpointermove = this.el.onpointerdown = this.el.onkeydown = null;
    if (document.fullscreenElement === this.el) document.exitFullscreen();
    this.video?.removeAttribute("src"); this.video?.load?.();
    this.el.hidden = true; this.el.innerHTML = "";
    this.currentSrc = this.currentOriginalUrl = "";
    const app = document.getElementById("app");
    if (app) { app.inert = false; app.removeAttribute("aria-hidden"); }
    document.body.classList.remove("player-open", "native-player-open");
    this.onClose?.();
  }

  #destroyHls() { this.hls?.destroy(); this.hls = null; }
}
