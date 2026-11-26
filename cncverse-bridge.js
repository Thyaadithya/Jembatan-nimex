// CNCVerse Bridge - Nuvio provider (tanpa APK / tanpa .cs3)
// Scrape situs anime/donghua sub Indo langsung dari JS.
// Ganti TMDB_KEY dengan API key TMDB gratis kamu.

const TMDB_KEY = 'ISI_TMDB_API_KEY';
const UA = 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36';
const TIMEOUT = 15000;
const DEBUG = true; // ganti false kalau udah jalan

// Domain bisa berubah. Kalau situs mati, ganti base-nya di sini.
const SITES = [
  { name: 'Anichin', base: 'https://anichin.club' },
  { name: 'Animexin', base: 'https://animexin.dev' },
  { name: 'Donghub', base: 'https://donghub.vip' },
  { name: 'Nimegami', base: 'https://nimegami.id' },
  { name: 'NontonAnimeID', base: 'https://s11.nontonanimeid.boats' },
  { name: 'Anoboy', base: 'https://anoboy.quest' },
  { name: 'Winbu', base: 'https://winbu.org' },
  { name: 'Dubbindo', base: 'https://www.dubbindo.site' },
  // Tambah sendiri kalau tau domain aktifnya:
  // { name: 'Otakudesu', base: 'https://otakudesu.xxx' },
  // { name: 'Samehadaku', base: 'https://samehadaku.xxx' },
];

// ---------- helpers ----------
let LOG = [];
const log = m => { LOG.push(String(m).slice(0, 160)); };

function withTimeout(p, ms) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
}

async function getText(url, headers) {
  const res = await withTimeout(fetch(url, { headers: Object.assign({ 'User-Agent': UA, 'Accept-Language': 'id,en;q=0.8' }, headers || {}) }), TIMEOUT);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.text();
}

function b64decode(s) {
  try {
    if (typeof atob === 'function') return atob(s);
    if (typeof Buffer !== 'undefined') return Buffer.from(s, 'base64').toString('utf8');
  } catch (e) {}
  return '';
}

const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const stripTags = s => String(s || '').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&#8211;|&#8217;/g, ' ').replace(/\s+/g, ' ').trim();

function similarity(a, b) {
  const A = norm(a).split(' ').filter(Boolean);
  const B = norm(b).split(' ').filter(Boolean);
  if (!A.length || !B.length) return 0;
  const sa = new Set(A), sb = new Set(B);
  let h1 = 0, h2 = 0;
  B.forEach(w => { if (sa.has(w)) h1++; });
  A.forEach(w => { if (sb.has(w)) h2++; });
  return Math.max(h1 / B.length, h2 / A.length);
}

function absUrl(base, u) {
  if (!u) return null;
  if (u.startsWith('//')) return 'https:' + u;
  if (u.startsWith('http')) return u;
  if (u.startsWith('/')) return base + u;
  return null;
}

function links(html) {
  const out = [];
  const re = /<a\b[^>]*?href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html))) {
    const tag = m[0];
    const t = (tag.match(/title=["']([^"']+)["']/i) || [])[1];
    out.push({ href: m[1], text: stripTags(t || m[2]) });
  }
  return out;
}

// ---------- TMDB ----------
async function getBaseTitles(tmdbId, mediaType) {
  const kind = mediaType === 'movie' ? 'movie' : 'tv';
  if (!TMDB_KEY || TMDB_KEY === 'ISI_TMDB_API_KEY') {
    // Tanpa API key: ambil judul dari halaman web TMDB
    const titles = [];
    for (const lang of ['en-US', 'ja-JP']) {
      try {
        const html = await getText('https://www.themoviedb.org/' + kind + '/' + tmdbId + '?language=' + lang);
        const og = (html.match(/<meta property="og:title" content="([^"]+)"/i) || [])[1];
        if (og) titles.push(stripTags(og).replace(/\s*\(\d{4}\)\s*$/, ''));
      } catch (e) {}
    }
    return Array.from(new Set(titles));
  }
  const j = JSON.parse(await getText('https://api.themoviedb.org/3/' + kind + '/' + tmdbId + '?api_key=' + TMDB_KEY));
  const titles = [j.name, j.title, j.original_name, j.original_title].filter(Boolean);
  try {
    const alt = JSON.parse(await getText('https://api.themoviedb.org/3/' + kind + '/' + tmdbId + '/alternative_titles?api_key=' + TMDB_KEY));
    (alt.results || alt.titles || []).slice(0, 6).forEach(x => x.title && titles.push(x.title));
  } catch (e) {}
  return Array.from(new Set(titles));
}


// Tambah judul romaji/sinonim dari AniList (tanpa API key)
async function getTitles(tmdbId, mediaType) {
  const base = await getBaseTitles(tmdbId, mediaType);
  const out = [];
  try {
    const q = 'query($s:String){Media(search:$s,type:ANIME){title{romaji english}synonyms}}';
    const res = await withTimeout(fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({ query: q, variables: { s: base[0] } }),
    }), TIMEOUT);
    const m = (await res.json()).data.Media;
    if (m) {
      if (m.title.romaji) out.push(m.title.romaji);
      if (m.title.english) out.push(m.title.english);
      (m.synonyms || []).filter(x => /^[\x00-\x7F]+$/.test(x)).slice(0, 3).forEach(x => out.push(x));
    }
  } catch (e) {}
  return Array.from(new Set(out.concat(base)));
}

// ---------- per-site flow ----------
async function findSeries(site, titles, season) {
  for (const t of titles.slice(0, 5)) {
    const q = season > 1 ? t + ' season ' + season : t;
    let html;
    try { html = await getText(site.base + '/?s=' + encodeURIComponent(q), { Referer: site.base }); } catch (e) { continue; }
    let best = null;
    links(html).forEach(l => {
      const u = absUrl(site.base, l.href);
      if (!u || u.indexOf(site.base.replace(/^https?:\/\/(www\.)?/, '')) === -1) return;
      if (/[?&]s=|\/page\/|\/genre|\/tag|\/category|\/author/i.test(u) || l.text.length < 2) return;
      const s = similarity(l.text, t) - (season <= 1 && /season\s*[2-9]/i.test(l.text) ? 0.3 : 0);
      if (!best || s > best.s) best = { u, s };
    });
    if (best && best.s >= 0.5) return best.u;
  }
  return null;
}

async function findEpisode(site, seriesUrl, episode) {
  const html = await getText(seriesUrl, { Referer: site.base });
  const n = String(episode);
  const re = new RegExp('(?:episode|eps|ep)[-\\s_]*0*' + n + '(?!\\d)', 'i');
  const hit = links(html).find(l => re.test(l.href) || re.test(l.text));
  return hit ? absUrl(site.base, hit.href) : null;
}

function collectEmbeds(html, base) {
  const out = [];
  const add = u => { u = absUrl(base, (u || '').replace(/&amp;/g, '&')); if (u && out.indexOf(u) === -1) out.push(u); };
  let m;
  const ifr = /<iframe\b[^>]*?(?:data-lazy-src|data-src|src)=["']([^"']+)["']/gi;
  while ((m = ifr.exec(html))) add(m[1]);
  // pola base64: data-em="..." atau <option value="...">
  const b64 = /(?:data-em|data-embed|<option[^>]*value)=["']([A-Za-z0-9+/=]{40,})["']/gi;
  while ((m = b64.exec(html))) {
    const d = b64decode(m[1]);
    const s = (d.match(/src=["']([^"']+)["']/i) || [])[1] || (/^https?:/.test(d) ? d : null);
    if (s) add(s);
  }
  return out;
}

async function resolveEmbed(embed, label, siteName) {
  if (/\.(m3u8|mp4)(\?|$)/i.test(embed)) {
    return [{ name: 'CNCVerse \u2022 ' + siteName, title: label, url: embed, quality: 'Auto', headers: { Referer: embed } }];
  }
  let html;
  try { html = await getText(embed, { Referer: embed }); } catch (e) { return []; }
  const found = [];
  const re = /(https?:\\?\/\\?\/[^"'\s<>\\]+(?:\\\/[^"'\s<>\\]+)*\.(?:m3u8|mp4)[^"'\s<>]*)/gi;
  let m;
  while ((m = re.exec(html))) {
    const u = m[1].replace(/\\\//g, '/').replace(/\\u0026/g, '&');
    if (found.indexOf(u) === -1) found.push(u);
  }
  return found.slice(0, 3).map(u => ({
    name: 'CNCVerse \u2022 ' + siteName,
    title: label,
    url: u,
    quality: /1080/.test(u) ? '1080p' : /720/.test(u) ? '720p' : /480/.test(u) ? '480p' : 'Auto',
    headers: { Referer: embed },
  }));
}

async function runSite(site, titles, mediaType, season, episode) {
  const series = await findSeries(site, titles, season);
  if (!series) { log(site.name + ': judul tidak ketemu di pencarian'); return []; }
  let page = series;
  if (mediaType !== 'movie') {
    page = await findEpisode(site, series, episode || 1);
    if (!page) { log(site.name + ': judul ketemu, episode ' + episode + ' tidak ketemu'); return []; }
  }
  const html = await getText(page, { Referer: site.base });
  const embeds = collectEmbeds(html, site.base).slice(0, 6);
  if (!embeds.length) { log(site.name + ': halaman episode ketemu, tapi embed/iframe kosong'); return []; }
  const label = titles[0] + (mediaType === 'movie' ? '' : ' E' + episode) + ' (Sub Indo)';
  const lists = await Promise.all(embeds.map(e => resolveEmbed(e, label, site.name).catch(() => [])));
  const all = [].concat.apply([], lists);
  if (!all.length) log(site.name + ': ' + embeds.length + ' embed ketemu, tapi link video gagal diambil');
  return all;
}

// ---------- entry point Nuvio ----------
async function getStreams(tmdbId, mediaType, season, episode) {
  LOG = [];
  let streams = [];
  try {
    const titles = await getTitles(tmdbId, mediaType);
    log('Judul dicari: ' + (titles.join(' | ') || '(KOSONG)'));
    if (titles.length) {
      const results = await Promise.all(SITES.map(s =>
        withTimeout(runSite(s, titles, mediaType, season || 1, episode || 1), 40000)
          .catch(e => { log(s.name + ': error ' + (e && e.message)); return []; })
      ));
      streams = [].concat.apply([], results);
    }
  } catch (e) {
    log('Error umum: ' + (e && e.message));
  }
  if (!streams.length && DEBUG) {
    return LOG.map(l => ({ name: 'CNCVerse DEBUG', title: l, url: 'https://example.com/debug', quality: 'Auto' }));
  }
  return streams;
}

module.exports = { getStreams };
if (typeof global !== 'undefined') global.getStreams = getStreams;
