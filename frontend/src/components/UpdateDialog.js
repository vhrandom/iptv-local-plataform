import { esc } from "./ChannelGrid.js?v=46";

const CLOSE_ICON = '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';

export function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value <= 0) return "0 MB";
  const mb = value / (1024 * 1024);
  const formatted = new Intl.NumberFormat("es-ES", { maximumFractionDigits: mb < 10 ? 1 : 0 }).format(mb);
  return `${formatted} MB`;
}

function versionLabel(info) {
  if (!info) return "—";
  return `${info.version || "0"} (${info.versionCode ?? "0"})`;
}

function statusText(state) {
  switch (state.status) {
    case "checking": return "Buscando actualizaciones en el servidor…";
    case "available": return state.canInstall === false
      ? "Hay una versión nueva. Android necesita permiso para instalar apps desconocidas."
      : "Hay una versión nueva disponible.";
    case "latest": return "Ya tienes la última versión publicada.";
    case "unavailable": return "El servidor todavía no tiene un APK publicado.";
    case "downloading": return "Descargando la actualización…";
    case "ready": return "Descarga completada. Confirma la instalación en el aviso de Android.";
    case "permission": return "Android necesita tu permiso para instalar la actualización.";
    case "error": return state.error || "No se pudo comprobar la actualización.";
    default: return "Comprobando…";
  }
}

function actionButton(label, action, { primary = false, disabled = false, close = false } = {}) {
  return `<button type="button" class="btn${primary ? " primary" : ""}" data-focus data-update-action="${action}"${close ? " data-dialog-close" : ""}${disabled ? " disabled" : ""}>${esc(label)}</button>`;
}

function actionsMarkup(state) {
  if (state.status === "checking") {
    return actionButton("Comprobando…", "check", { disabled: true }) + actionButton("Cerrar", "close", { close: true });
  }
  if (state.status === "downloading") {
    return actionButton("Cancelar descarga", "cancel");
  }
  if (state.status === "permission" || (state.status === "available" && state.canInstall === false)) {
    return actionButton("Abrir ajustes de instalación", "permission", { primary: true })
      + actionButton("Comprobar de nuevo", "check")
      + actionButton("Cerrar", "close", { close: true });
  }
  if (state.status === "available") {
    return actionButton("Descargar e instalar", "install", { primary: true })
      + actionButton("Comprobar de nuevo", "check")
      + actionButton("Cerrar", "close", { close: true });
  }
  if (state.status === "ready") {
    return actionButton("Reintentar instalación", "install", { primary: true })
      + actionButton("Comprobar de nuevo", "check")
      + actionButton("Cerrar", "close", { close: true });
  }
  return actionButton("Comprobar de nuevo", "check", { primary: true })
    + actionButton("Cerrar", "close", { close: true });
}

export function renderUpdateDialog(state) {
  const remote = state.remote;
  const current = state.current;
  const available = state.status === "available";
  const progress = Math.max(0, Math.min(100, Number(state.percent) || 0));
  const canShowProgress = state.status === "downloading";
  const remoteVersion = remote?.available ? versionLabel(remote) : "Sin APK";
  const remoteSize = remote?.available ? formatBytes(remote.size) : "—";
  const closeButton = state.status === "downloading"
    ? ""
    : `<button type="button" class="update-close" data-focus data-update-action="close" data-dialog-close aria-label="Cerrar actualización">${CLOSE_ICON}</button>`;

  return `<div class="update-panel">
    ${closeButton}
    <header class="update-head">
      <span class="update-kicker">APK Android</span>
      <h2 id="updateTitle">Actualizar aplicación</h2>
      <p>Descarga e instala la última versión desde tu propio servidor, sin conectar la tablet por USB.</p>
    </header>
    <div class="update-versions">
      <div class="update-version-card">
        <span>Instalada</span>
        <strong>${esc(versionLabel(current))}</strong>
      </div>
      <div class="update-version-card${available ? " is-new" : ""}">
        <span>Disponible</span>
        <strong>${esc(remoteVersion)}</strong>
        <small>${esc(remoteSize)}</small>
      </div>
    </div>
    <p class="update-status${state.status === "error" ? " is-error" : ""}" role="status" aria-live="polite">${esc(statusText(state))}</p>
    <div class="update-progress" data-update-progress role="progressbar" aria-label="Progreso de descarga" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progress}"${canShowProgress ? "" : " hidden"}>
      <span data-update-bar style="width:${progress}%"></span>
    </div>
    <p class="update-progress-label" data-update-progress-label${canShowProgress ? "" : " hidden"}>Descargando… ${progress} %</p>
    <p class="update-note">La actualización conserva tus favoritos y la dirección del servidor. El APK solo se descarga desde tu red local.</p>
    <div class="update-actions">${actionsMarkup(state)}</div>
  </div>`;
}
