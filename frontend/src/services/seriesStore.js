// Almacén compacto de series: guarda los capítulos en columnas y solo crea
// objetos cuando hace falta abrir una serie o reproducir un capítulo.
const SERIES_GROUP = "Series";
const EPISODE_CACHE_LIMIT = 6;

const compareEpisodes = (a, b) =>
  (a.season ?? Number.MAX_SAFE_INTEGER) - (b.season ?? Number.MAX_SAFE_INTEGER) ||
  (a.episode ?? Number.MAX_SAFE_INTEGER) - (b.episode ?? Number.MAX_SAFE_INTEGER) ||
  a.name.localeCompare(b.name, "es");

export function createSeriesStore() {
  const entries = new Map();
  let entryList = [];
  let logos = [];
  let ids = [];
  let urls = [];
  let seasons = [];
  let episodes = [];
  let titles = [];
  let episodeLogos = [];
  let episodeLookup = null;
  const episodeCache = new Map();

  function clear() {
    entries.clear();
    entryList = [];
    logos = [];
    ids = [];
    urls = [];
    seasons = [];
    episodes = [];
    titles = [];
    episodeLogos = [];
    episodeLookup = null;
    episodeCache.clear();
  }

  function resolveLogo(index) {
    return index >= 0 && index < logos.length ? logos[index] || "" : "";
  }

  function makeEntry(title, seasonList, logo, start, count) {
    const entry = {
      title,
      seasons: Array.isArray(seasonList) ? seasonList : [],
      logo: typeof logo === "string" ? logo : resolveLogo(logo),
      start,
      count,
      episodeCount: count,
    };
    entry.hasFavorite = favs => {
      for (let i = start; i < start + count; i++) {
        if (favs.has(ids[i])) return true;
      }
      return false;
    };
    entry.getEpisodes = () => episodesFor(entry);
    entry.searchChannel = {
      id: ids[start] || "",
      type: "series",
      series: title,
      name: title,
      group: SERIES_GROUP,
      logo: entry.logo,
      season: null,
      episode: null,
      episode_title: "",
    };
    return entry;
  }

  function buildEpisode(entry, index) {
    const title = titles[index] || "";
    return {
      id: ids[index] || "",
      url: urls[index] || "",
      name: title,
      group: SERIES_GROUP,
      series: entry.title,
      season: seasons[index] ?? null,
      episode: episodes[index] ?? null,
      episode_title: title,
      logo: episodeLogos[index] >= 0 ? resolveLogo(episodeLogos[index]) : entry.logo,
      type: "series",
    };
  }

  function episodesFor(entryOrTitle) {
    const entry = typeof entryOrTitle === "string" ? entries.get(entryOrTitle) : entryOrTitle;
    if (!entry) return [];
    const cached = episodeCache.get(entry.title);
    if (cached) {
      episodeCache.delete(entry.title);
      episodeCache.set(entry.title, cached);
      return cached;
    }
    const list = [];
    const end = Math.min(entry.start + entry.count, ids.length);
    for (let i = entry.start; i < end; i++) list.push(buildEpisode(entry, i));
    list.sort(compareEpisodes);
    episodeCache.set(entry.title, list);
    if (episodeCache.size > EPISODE_CACHE_LIMIT) {
      episodeCache.delete(episodeCache.keys().next().value);
    }
    return list;
  }

  function entryForIndex(index) {
    let low = 0;
    let high = entryList.length - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      const entry = entryList[mid];
      if (index < entry.start) high = mid - 1;
      else if (index >= entry.start + entry.count) low = mid + 1;
      else return entry;
    }
    return null;
  }

  function episodeIndex(id) {
    if (!id || !ids.length) return -1;
    if (!episodeLookup) {
      episodeLookup = new Map();
      for (let i = 0; i < ids.length; i++) {
        if (ids[i] && !episodeLookup.has(ids[i])) episodeLookup.set(ids[i], i);
      }
    }
    return episodeLookup.has(id) ? episodeLookup.get(id) : -1;
  }

  function findEpisode(id) {
    const index = episodeIndex(id);
    if (index < 0) return null;
    const entry = entryForIndex(index);
    return entry ? buildEpisode(entry, index) : null;
  }

  function hasEpisode(id) {
    return episodeIndex(id) >= 0;
  }

  function searchText(entry) {
    if (!entry || !entry.count) return "";
    return titles.slice(entry.start, entry.start + entry.count).join(" ");
  }

  function loadCompact(payload) {
    clear();
    if (!payload || payload.format !== "series-v1") return;
    logos = Array.isArray(payload.logos) ? payload.logos : [];
    ids = Array.isArray(payload.ids) ? payload.ids : [];
    urls = Array.isArray(payload.urls) ? payload.urls : [];
    seasons = Array.isArray(payload.seasons) ? payload.seasons : [];
    episodes = Array.isArray(payload.episodes) ? payload.episodes : [];
    titles = Array.isArray(payload.titles) ? payload.titles : [];
    episodeLogos = Array.isArray(payload.episode_logos) ? payload.episode_logos : [];
    const metas = Array.isArray(payload.series) ? payload.series : [];
    for (const meta of metas) {
      if (!Array.isArray(meta) || typeof meta[0] !== "string") continue;
      const [title, seasonList, logoIndex, start, count] = meta;
      const safeStart = Math.max(0, Number(start) || 0);
      const safeCount = Math.max(0, Math.min(Number(count) || 0, ids.length - safeStart));
      const entry = makeEntry(
        title,
        seasonList,
        resolveLogo(Number(logoIndex)),
        safeStart,
        safeCount
      );
      entries.set(title, entry);
      entryList.push(entry);
    }
  }

  function loadChannels(channels) {
    clear();
    const grouped = new Map();
    const order = [];
    for (const channel of channels || []) {
      if (channel?.type !== "series") continue;
      const title = channel.series || channel.name || "Serie sin título";
      let list = grouped.get(title);
      if (!list) {
        list = [];
        grouped.set(title, list);
        order.push(title);
      }
      list.push(channel);
    }
    const logoIndex = new Map();
    const logoId = value => {
      if (!value) return -1;
      let index = logoIndex.get(value);
      if (index === undefined) {
        index = logos.length;
        logoIndex.set(value, index);
        logos.push(value);
      }
      return index;
    };
    for (const title of order) {
      const list = grouped.get(title);
      const start = ids.length;
      const seasonSet = new Set();
      let groupLogo = "";
      for (const channel of list) {
        const logo = channel.logo || "";
        if (!groupLogo && logo) groupLogo = logo;
        const season = channel.season ?? null;
        if (season != null) seasonSet.add(season);
        ids.push(channel.id || "");
        urls.push(channel.url || "");
        seasons.push(season);
        episodes.push(channel.episode ?? null);
        titles.push(channel.episode_title || channel.name || "");
        episodeLogos.push(logoId(logo));
      }
      const entry = makeEntry(title, [...seasonSet].sort((a, b) => a - b), logoId(groupLogo), start, list.length);
      entries.set(title, entry);
      entryList.push(entry);
    }
  }

  function load(payload) {
    if (Array.isArray(payload)) loadChannels(payload);
    else loadCompact(payload);
  }

  return {
    entries,
    clear,
    load,
    episodesFor,
    findEpisode,
    hasEpisode,
    searchText,
    get size() { return entries.size; },
    get episodeCount() { return ids.length; },
  };
}
