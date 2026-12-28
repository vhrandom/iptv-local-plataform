// Navegación espacial para control remoto (D-Pad), teclado y mando.
// En las filas de Inicio mueve por columnas y conserva la posición vertical;
// en el resto de vistas mantiene la navegación geométrica.
const DIRS = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
  37: [-1, 0], 39: [1, 0], 38: [0, -1], 40: [0, 1],
};
const BACK_KEYS = new Set(["Escape", "GoBack", "BrowserBack", "Back"]);
const FOCUSABLE = "[data-focus]:not(:disabled)";

// Busca el ancestro con desplazamiento real en el eje indicado. Se evita la
// fila horizontal en el eje vertical porque `overflow-x:auto` hace que el
// navegador calcule también `overflow-y:auto` aunque no tenga alto sobrante.
function scrollableParent(el, axis) {
  let node = el.parentElement;
  while (node && node !== document.body && node !== document.documentElement) {
    const style = getComputedStyle(node);
    if (axis === "x") {
      if (/(auto|scroll)/.test(style.overflowX) && node.scrollWidth > node.clientWidth + 1) return node;
    } else if (!node.classList.contains("media-row-track")) {
      if (/(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 1) return node;
    }
    node = node.parentElement;
  }
  return null;
}

function focusables(container) {
  return [...container.querySelectorAll(FOCUSABLE)]
    .filter(el => isRendered(el));
}

function isRendered(el) {
  if (el.getClientRects().length > 0) return true;
  // Las tarjetas dentro de filas/cuadrículas con `content-visibility:auto`
  // pueden no tener rects mientras están fuera de pantalla; siguen siendo
  // enfocables y el navegador las renderiza al recibir el foco.
  if (!el.closest(".media-row, .poster-card-wrap, .live-card-wrap, .card")) return false;
  for (let node = el; node && node !== document.body; node = node.parentElement) {
    if (node.hidden) return false;
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") return false;
  }
  return true;
}

function elementRect(el) {
  const rect = el.getBoundingClientRect();
  if (rect.width || rect.height) return rect;
  const holder = el.closest(".media-row, .poster-card-wrap, .live-card-wrap, .card");
  return holder ? holder.getBoundingClientRect() : rect;
}

export class RemoteFocus {
  constructor({ onBack, onMenu } = {}) {
    this.enabled = true;
    this.onBack = onBack; this.onMenu = onMenu;
    document.addEventListener("keydown", e => this.#key(e));
    document.addEventListener("focusin", e => e.target.classList?.add("focused"));
    document.addEventListener("focusout", e => e.target.classList?.remove("focused"));
  }

  focusFirst(root = document) {
    root.querySelector(FOCUSABLE)?.focus();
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
    const active = document.activeElement;
    if (!active || !root.contains(active)) { this.focusFirst(root); return; }
    if (dx && this.#moveHorizontal(active, dx, root)) return;
    if (dy && this.#moveVertical(active, dy, root)) return;
    this.#moveSpatial([dx, dy], root, active);
  }

  #moveHorizontal(active, dx, root) {
    // Las pestañas se recorren como una fila; al llegar al extremo se deja
    // paso a la navegación espacial para alcanzar las acciones de la cabecera.
    if (active.classList.contains("tab")) {
      const tabs = focusables(root.querySelector(".tabs") || root);
      const index = tabs.indexOf(active);
      if (index < 0) return false;
      const next = tabs[index + dx];
      if (next) { this.#focus(next); return true; }
      return false;
    }

    const hero = active.closest(".hero-billboard");
    if (hero) {
      const items = focusables(hero);
      const index = items.indexOf(active);
      if (index < 0) return false;
      const next = items[index + dx];
      if (next) this.#focus(next);
      return true;
    }

    const track = active.closest(".media-row-track");
    if (!track) return false;
    const items = focusables(track);
    const index = items.indexOf(active);
    if (index < 0) return false;
    const next = items[index + dx];
    // En los extremos de una fila no saltamos a otra fila.
    if (next) this.#focus(next);
    return true;
  }

  #moveVertical(active, dy, root) {
    // Desde la cabecera se baja al primer contenido.
    if (active.closest(".top")) {
      if (dy > 0) {
        const first = this.#firstContent(root);
        if (first) { this.#focus(first); return true; }
      }
      return true;
    }

    // En el panel de búsqueda, abajo entra en los resultados y arriba vuelve al campo.
    if (active.closest(".search-panel-head")) {
      if (dy > 0) {
        const first = root.querySelector("#searchPanelResults [data-focus]:not(:disabled)");
        if (first) { this.#focus(first); return true; }
      }
      return true;
    }
    if (active.closest(".search-panel-results")) {
      if (dy < 0) {
        if (this.#moveSpatial([0, dy], root, active)) return true;
        const input = root.querySelector("#searchPanelInput");
        if (input) { this.#focus(input); return true; }
      }
      return false;
    }

    const hero = active.closest(".hero-billboard");
    if (hero) {
      if (dy < 0) {
        const entry = this.#topEntry(root);
        if (entry) { this.#focus(entry); return true; }
      } else if (dy > 0) {
        const firstRowItem = root.querySelector("#results .media-row-track [data-focus]:not(:disabled)");
        if (firstRowItem) { this.#focus(firstRowItem); return true; }
      }
      return true;
    }

    const track = active.closest(".media-row-track");
    if (!track) return false;

    const rows = [...root.querySelectorAll(".media-row-track")];
    const rowIndex = rows.indexOf(track);
    if (rowIndex < 0) return false;
    const current = focusables(track);
    const column = current.indexOf(active);

    for (let i = rowIndex + dy; i >= 0 && i < rows.length; i += dy) {
      const items = focusables(rows[i]);
      if (!items.length) continue;
      const target = items[Math.max(0, Math.min(column, items.length - 1))];
      if (target) this.#focus(target);
      return true;
    }

    // Desde la primera fila, arriba lleva al hero destacado si existe, o a la entrada activa de la cabecera.
    if (dy < 0) {
      const heroBtn = root.querySelector(".hero-billboard [data-focus]:not(:disabled)");
      if (heroBtn) { this.#focus(heroBtn); return true; }
      const entry = this.#topEntry(root);
      if (entry) { this.#focus(entry); return true; }
    }
    return true;
  }

  #topEntry(root) {
    return root.querySelector(".tab[aria-selected='true']")
      || root.querySelector(".top-link.is-active")
      || root.querySelector(".tab");
  }

  #firstContent(root) {
    return root.querySelector("#results .hero-billboard [data-focus]:not(:disabled)")
      || root.querySelector("#results .media-row-track [data-focus]:not(:disabled)")
      || root.querySelector("#results [data-focus]:not(:disabled)")
      || root.querySelector("main [data-focus]:not(:disabled)");
  }

  #focusImmediate(el) {
    el.focus({ preventScroll: true });
    this.#ensureVisible(el);
  }

  // Mantiene visible el elemento enfocado sin depender de scrollIntoView:
  // algunas WebView de Android TV ignoran sus opciones o no desplazan la
  // página cuando el foco está dentro de un carrusel horizontal.
  #ensureVisible(el) {
    const hScroller = scrollableParent(el, "x");
    if (hScroller) {
      const rect = elementRect(el);
      const box = hScroller.getBoundingClientRect();
      const pad = Math.min(48, Math.max(12, box.width * 0.04));
      if (rect.left < box.left + pad || rect.right > box.right - pad) {
        const target = hScroller.scrollLeft + (rect.left + rect.width / 2) - (box.left + box.width / 2);
        const max = Math.max(0, hScroller.scrollWidth - hScroller.clientWidth);
        hScroller.scrollLeft = Math.max(0, Math.min(target, max));
      }
    }

    // Dos pasadas para absorber cambios de alto de filas diferidas
    // (content-visibility: auto) tras el primer desplazamiento.
    for (let pass = 0; pass < 2; pass++) {
      const vScroller = scrollableParent(el, "y");
      const rect = elementRect(el);
      if (vScroller) {
        const box = vScroller.getBoundingClientRect();
        const pad = 16;
        let delta = 0;
        if (rect.top < box.top + pad) delta = rect.top - (box.top + pad);
        else if (rect.bottom > box.bottom - pad) delta = rect.bottom - (box.bottom - pad);
        if (Math.abs(delta) < 1) break;
        vScroller.scrollTop += delta;
      } else {
        const viewportH = window.innerHeight || document.documentElement.clientHeight;
        if (!viewportH) break;
        let topInset = 0;
        const header = document.querySelector(".top");
        if (header) {
          const hb = header.getBoundingClientRect();
          const pos = getComputedStyle(header).position;
          if ((pos === "sticky" || pos === "fixed") && hb.bottom > 0 && hb.height < viewportH / 2) {
            topInset = hb.bottom;
          }
        }
        const minTop = topInset + 10;
        const maxBottom = viewportH - 16;
        let delta = 0;
        if (rect.top < minTop) delta = rect.top - minTop;
        else if (rect.bottom > maxBottom) delta = rect.bottom - maxBottom;
        if (Math.abs(delta) < 1) break;
        window.scrollBy(0, Math.round(delta));
      }
    }
  }

  #focus(el) {
    this.#focusImmediate(el);
  }

  #moveSpatial([dx, dy], root, cur) {
    const items = focusables(root);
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
    if (best) { this.#focus(best); return true; }
    return false;
  }
}
