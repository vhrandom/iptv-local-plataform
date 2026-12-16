// Navegación espacial para control remoto (D-Pad), teclado y mando.
// Mueve el foco entre elementos [data-focus] según la dirección pulsada
// y mantiene la clase .focused en el elemento activo.
const DIRS = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
  37: [-1, 0], 39: [1, 0], 38: [0, -1], 40: [0, 1],
};
const BACK_KEYS = new Set(["Escape", "GoBack", "BrowserBack", "Back"]);

export class RemoteFocus {
  constructor({ onBack, onMenu } = {}) {
    this.enabled = true;
    this.onBack = onBack; this.onMenu = onMenu;
    document.addEventListener("keydown", e => this.#key(e));
    document.addEventListener("focusin", e => e.target.classList?.add("focused"));
    document.addEventListener("focusout", e => e.target.classList?.remove("focused"));
  }

  focusFirst(root = document) {
    root.querySelector("[data-focus]:not(:disabled)")?.focus();
  }

  #key(e) {
    if (!this.enabled) return;
    const dialog = document.querySelector("dialog[open]");
    const root = dialog || document;
    const typing = e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA";
    const dir = DIRS[e.key] || DIRS[e.keyCode];
    if (dir) {
      if (typing && dir[1] === 0) return; // izquierda/derecha editan el texto
      e.preventDefault();
      this.#move(dir, root);
      return;
    }
    if (BACK_KEYS.has(e.key) || (e.keyCode === 4 && !typing)) {
      if (dialog) {
        const cancel = dialog.querySelector("[data-dialog-close]");
        if (cancel && !cancel.hidden) { e.preventDefault(); dialog.close(); }
        return;
      }
      this.onBack?.(e);
      return;
    }
    if (e.key === "Backspace") {
      if (typing) return;
      if (dialog) {
        const cancel = dialog.querySelector("[data-dialog-close]");
        if (cancel && !cancel.hidden) { e.preventDefault(); dialog.close(); }
        return;
      }
      this.onBack?.(e);
      return;
    }
    if (e.key === "ContextMenu" || e.key === "Apps" || e.key === "f" || e.key === "F" || e.keyCode === 82) {
      if (!typing && (!dialog || dialog.id === "infoDialog")) { e.preventDefault(); this.onMenu?.(e); }
    }
  }

  #move([dx, dy], root = document) {
    const items = [...root.querySelectorAll("[data-focus]:not(:disabled)")]
      .filter(el => el.getClientRects().length > 0);
    const cur = items.includes(document.activeElement) ? document.activeElement : null;
    if (!cur) { items[0]?.focus(); return; }
    const a = cur.getBoundingClientRect(), ac = [a.left + a.width / 2, a.top + a.height / 2];
    let best = null, bestScore = Infinity;
    for (const el of items) {
      if (el === cur) continue;
      const b = el.getBoundingClientRect();
      const vx = b.left + b.width / 2 - ac[0], vy = b.top + b.height / 2 - ac[1];
      const along = dx ? vx * dx : vy * dy, across = dx ? Math.abs(vy) : Math.abs(vx);
      if (along <= 4) continue;
      const score = along + across * 2.5;
      if (score < bestScore) { best = el; bestScore = score; }
    }
    if (best) { best.focus({ preventScroll: true }); best.scrollIntoView({ block: "nearest", inline: "nearest" }); }
  }
}
