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
    if (!r.ok) throw new Error(`El servidor respondió HTTP ${r.status}`);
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
  channels: () => req("/api/v1/channels"),
  epg: () => req("/api/v1/epg/current"),
  favorites: () => req("/api/v1/favorites"),
  refresh: () => req("/api/v1/refresh", { method: "POST" }, 60000),
  setFavorite: (channel_id, favorite) => req("/api/v1/favorites", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ channel_id, favorite }),
  }),
  streamUrl: url => `${getBase()}/stream/proxy?url=${encodeURIComponent(url)}`,
};
