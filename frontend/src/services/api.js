const KEY = "iptv_server";

// En el navegador servido por el backend, se usa el mismo origen.
// En la app Capacitor (https://localhost / http://localhost) hay que indicar el servidor.
const isCapacitor = () => !!window.Capacitor?.isNativePlatform?.();

export const getBase = () => {
  const stored = localStorage.getItem(KEY);
  if (stored) return stored.trim().replace(/\/+$/, "");
  return isCapacitor() ? "" : location.origin;
};
export const setBase = url => localStorage.setItem(KEY, url.trim().replace(/\/+$/, ""));
export const needsServer = () => getBase() === "";

async function req(path, opts = {}, timeout = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const r = await fetch(getBase() + path, { ...opts, signal: controller.signal });
    if (!r.ok) {
      let detail = `El servidor respondió HTTP ${r.status}`;
      try {
        const body = await r.json();
        if (typeof body?.detail === "string" && body.detail.trim()) detail = body.detail;
      } catch { /* la respuesta de error no era JSON */ }
      throw new Error(detail);
    }
    return await r.json();
  } catch (error) {
    if (error?.name === "AbortError") throw new Error("Tiempo de espera agotado");
    if (error instanceof TypeError) throw new Error("No se pudo conectar con el servidor");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export const api = {
  channels: (type = "") => req(`/api/v1/channels${type ? `?type=${encodeURIComponent(type)}` : ""}`, {}, 60000),
  favorites: () => req("/api/v1/favorites"),
  metadata: channel_id => req(`/api/v1/metadata?channel_id=${encodeURIComponent(channel_id)}`, {}, 30000),
  seriesMetadata: title => req(`/api/v1/series/metadata?title=${encodeURIComponent(title)}`, {}, 30000),
  metadataBatch: ({ movies = [], series = [] } = {}) => req("/api/v1/metadata/batch", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ movies, series }),
  }, 45000),
  seriesCompact: () => req("/api/v1/channels?type=series&compact=1", {}, 60000),
  expandSearch: q => req(`/api/v1/search/expand?q=${encodeURIComponent(q)}`, {}, 10000),
  personSearch: q => req(`/api/v1/person/search?q=${encodeURIComponent(q)}`, {}, 15000),
  personCredits: personId => req(`/api/v1/person/${encodeURIComponent(personId)}/credits`, {}, 30000),
  refresh: () => req("/api/v1/refresh", { method: "POST" }, 60000),
  appVersion: () => req("/api/v1/app/version", {}, 10000),
  setFavorite: (channel_id, favorite) => req("/api/v1/favorites", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ channel_id, favorite }),
  }),
  streamUrl: url => `${getBase()}/stream/proxy?url=${encodeURIComponent(url)}`,
};
