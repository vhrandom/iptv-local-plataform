import { esc, pct, favButton } from "./ChannelGrid.js?v=33";

const hm = iso => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export function EpgGuide(channels, epg, favs) {
  const rows = channels.filter(c => epg[c.id]);
  if (!rows.length) {
    return `<div class="empty">No hay información de guía. Configura EPG_SOURCE con una fuente XMLTV o coloca un archivo .xml/.xmltv/.xml.gz/.xmltv.gz en backend/data/. Verifica que los tvg-id de la lista M3U coincidan con el channel id del XMLTV.</div>`;
  }
  return `<div class="guide">${rows.map(c => {
    const { now, next } = epg[c.id];
    return `<div class="row-wrap">
      <button type="button" class="row" data-focus data-id="${esc(c.id)}">
        <span class="channel-name">${esc(c.name)}</span>
        <span class="program">
          <span class="program-title">${esc(now?.title || "Sin programación")}</span>
          ${now ? `<span class="t">${hm(now.start)}–${hm(now.stop)}</span><span class="bar"><i style="width:${pct(now)}%"></i></span>` : ""}
        </span>
        <span class="next">${next ? `Sigue: ${esc(next.title)} · ${hm(next.start)}` : ""}</span>
      </button>
      ${favButton(c.id, favs)}
    </div>`;
  }).join("")}</div>`;
}
