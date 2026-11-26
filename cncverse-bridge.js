// CNCVerse Bridge - Nuvio provider (tanpa APK / tanpa .cs3)
// Ditulis pakai Promise biasa (tanpa async/await) supaya aman di Hermes.

var DEBUG = true; // ganti false kalau sudah jalan
var TIMEOUT = 15000;
var UA = 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36';

// Domain bisa berubah. Kalau situs mati, ganti base-nya di sini.
var SITES = [
  { name: 'Anichin', base: 'https://anichin.club' },
  { name: 'Animexin', base: 'https://animexin.dev' },
  { name: 'Donghub', base: 'https://donghub.vip' },
  { name: 'Nimegami', base: 'https://nimegami.id' },
  { name: 'NontonAnimeID', base: 'https://s11.nontonanimeid.boats' },
  { name: 'Anoboy', base: 'https://anoboy.quest' },
  { name: 'Winbu', base: 'https://winbu.org' },
  { name: 'Dubbindo', base: 'https://www.dubbindo.site' }
];

// ---------- helpers ----------
var LOG = [];
function log(m) { LOG.push(String(m).slice(0, 160)); }

function withTimeout(p, ms) {
  return new Promise(function (resolve, reject) {
    var t = setTimeout(function () { reject(new Error('timeout')); }, ms);
    p.then(function (v) { clearTimeout(t); resolve(v); }, function (e) { clearTimeout(t); reject(e); });
  });
}

function getText(url, headers) {
  var h = Object.assign({ 'User-Agent': UA, 'Accept-Language': 'id,en;q=0.8' }, headers || {});
  return withTimeout(fetch(url, { headers: h }), TIMEOUT).then(function (res) {
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.text();
  });
}

function b64decode(s) {
  try {
    if (typeof atob === 'function') return atob(s);
    if (typeof Buffer !== 'undefined') return Buffer.from(s, 'base64').toString('utf8');
  } catch (e) {}
  return '';
}

function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
function stripTags(s) {
  return String(s || '').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&')
    .replace(/&#x27;|&#39;|&#8217;/g, "'").replace(/&quot;/g, '"').replace(/&#8211;/g, '-')
    .replace(/\s+/g, ' ').trim();
}
function uniq(arr) { var o = []; arr.forEach(function (x) { if (x && o.indexOf(x) === -1) o.push(x); }); return o; }
function isLatin(s) { return /^[\x00-\x7F]+$/.test(s); }

function similarity(a, b) {
  var A = norm(a).split(' ').filter(Boolean);
  var B = norm(b).split(' ').filter(Boolean);
  if (!A.length || !B.length) return 0;
  var sa = {}, sb = {}, h1 = 0, h2 = 0;
  A.forEach(function (w) { sa[w] = 1; });
  B.forEach(function (w) { sb[w] = 1; });
  B.forEach(function (w) { if (sa[w]) h1++; });
  A.forEach(function (w) { if (sb[w]) h2++; });
  return Math.max(h1 / B.length, h2 / A.length);
}

function absUrl(base, u) {
  if (!u) return null;
  if (u.indexOf('//') === 0) return 'https:' + u;
  if (u.indexOf('http') === 0) return u;
  if (u.indexOf('/') === 0) return base + u;
  return null;
}

function links(html) {
  var out = [], m;
  var re = /<a\b[^>]*?href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  while ((m = re.exec(html))) {
    var t = (m[0].match(/title=["']([^"']+)["']/i) || [])[1];
    out.push({ href: m[1], text: stripTags(t || m[2]) });
  }
  return out;
}

// ---------- judul: TMDB (halaman web) + AniList ----------
function titlesFromWikidata(tmdbId, mediaType) {
  var prop = mediaType === 'movie' ? 'P4947' : 'P4983';
  var q = 'SELECT ?l ?a WHERE { ?i wdt:' + prop + ' "' + tmdbId + '". ' +
    'OPTIONAL { ?i rdfs:label ?l FILTER(lang(?l)="en") } ' +
    'OPTIONAL { ?i skos:altLabel ?a FILTER(lang(?a)="en") } } LIMIT 12';
  var url = 'https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q);
  return withTimeout(fetch(url, { headers: { 'Accept': 'application/sparql-results+json', 'User-Agent': 'CNCVerseBridge/1.0 (nuvio provider)' } }), TIMEOUT)
    .then(function (res) { if (!res.ok) throw new Error('HTTP ' + res.status); return res.json(); })
    .then(function (j) {
      var out = [];
      ((j && j.results && j.results.bindings) || []).forEach(function (b) {
        if (b.l && b.l.value) out.push(b.l.value);
        if (b.a && b.a.value) out.push(b.a.value);
      });
      return uniq(out).slice(0, 4);
    });
}

function titlesFromTmdbWeb(tmdbId, mediaType) {
  var kind = mediaType === 'movie' ? 'movie' : 'tv';
  // tanpa header kustom: beberapa kali TMDB menolak User-Agent buatan
  return withTimeout(fetch('https://www.themoviedb.org/' + kind + '/' + tmdbId + '?language=en-US'), TIMEOUT)
    .then(function (res) { if (!res.ok) throw new Error('HTTP ' + res.status); return res.text(); })
    .then(function (html) {
      var og = (html.match(/<meta property="og:title" content="([^"]+)"/i) || [])[1];
      return og ? [stripTags(og).replace(/\s*\(\d{4}\)\s*$/, '')] : [];
    });
}

function getBaseTitles(tmdbId, mediaType) {
  return titlesFromWikidata(tmdbId, mediaType).catch(function (e) {
    log('Wikidata: ' + (e && e.message)); return [];
  }).then(function (t) {
    if (t.length) return t;
    log('Wikidata: tidak ada hasil, coba TMDB web');
    return titlesFromTmdbWeb(tmdbId, mediaType).catch(function (e) {
      log('TMDB web: ' + (e && e.message)); return [];
    });
  });
}

function getTitles(tmdbId, mediaType) {
  return getBaseTitles(tmdbId, mediaType).then(function (base) {
    if (!base.length) return base;
    var q = 'query($s:String){Media(search:$s,type:ANIME){title{romaji english}synonyms}}';
    return withTimeout(fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({ query: q, variables: { s: base[0] } })
    }), TIMEOUT).then(function (r) { return r.json(); }).then(function (j) {
      var m = j && j.data && j.data.Media, out = [];
      if (m) {
        if (m.title.romaji) out.push(m.title.romaji);
        if (m.title.english) out.push(m.title.english);
        (m.synonyms || []).filter(isLatin).slice(0, 3).forEach(function (x) { out.push(x); });
      }
      return uniq(out.concat(base));
    }).catch(function (e) { log('AniList: ' + (e && e.message)); return base; });
  });
}

// ---------- alur per situs ----------
function findSeries(site, titles, season) {
  var list = titles.filter(isLatin).slice(0, 5);
  var host = site.base.replace(/^https?:\/\/(www\.)?/, '');
  var lastErr = null;
  function tryAt(i) {
    if (i >= list.length) { if (lastErr) log(site.name + ': ' + lastErr); return Promise.resolve(null); }
    var t = list[i];
    var q = season > 1 ? t + ' season ' + season : t;
    return getText(site.base + '/?s=' + encodeURIComponent(q), { Referer: site.base }).then(function (html) {
      var best = null;
      links(html).forEach(function (l) {
        var u = absUrl(site.base, l.href);
        if (!u || u.indexOf(host) === -1) return;
        if (/[?&]s=|\/page\/|\/genre|\/tag|\/category|\/author/i.test(u) || l.text.length < 2) return;
        var s = similarity(l.text, t) - (season <= 1 && /season\s*[2-9]/i.test(l.text) ? 0.3 : 0);
        if (!best || s > best.s) best = { u: u, s: s };
      });
      if (best && best.s >= 0.5) return best.u;
      return tryAt(i + 1);
    }, function (e) { lastErr = e && e.message; return tryAt(i + 1); });
  }
  return tryAt(0);
}

function findEpisode(site, seriesUrl, episode) {
  return getText(seriesUrl, { Referer: site.base }).then(function (html) {
    var re = new RegExp('(?:episode|eps|ep)[-\\s_]*0*' + String(episode) + '(?!\\d)', 'i');
    var hit = links(html).filter(function (l) { return re.test(l.href) || re.test(l.text); })[0];
    return hit ? absUrl(site.base, hit.href) : null;
  });
}

function collectEmbeds(html, base) {
  var out = [], m;
  function add(u) {
    u = absUrl(base, (u || '').replace(/&amp;/g, '&'));
    if (u && out.indexOf(u) === -1) out.push(u);
  }
  var ifr = /<iframe\b[^>]*?(?:data-lazy-src|data-src|src)=["']([^"']+)["']/gi;
  while ((m = ifr.exec(html))) add(m[1]);
  var b64 = /(?:data-em|data-embed|<option[^>]*value)=["']([A-Za-z0-9+\/=]{40,})["']/gi;
  while ((m = b64.exec(html))) {
    var d = b64decode(m[1]);
    var s = (d.match(/src=["']([^"']+)["']/i) || [])[1] || (/^https?:/.test(d) ? d : null);
    if (s) add(s);
  }
  return out;
}

function resolveEmbed(embed, label, siteName) {
  var name = 'CNCVerse \u2022 ' + siteName;
  if (/\.(m3u8|mp4)(\?|$)/i.test(embed)) {
    return Promise.resolve([{ name: name, title: label, url: embed, quality: 'Auto', headers: { Referer: embed } }]);
  }
  return getText(embed, { Referer: embed }).then(function (html) {
    var found = [], m;
    var re = /(https?:\\?\/\\?\/[^"'\s<>\\]+(?:\\\/[^"'\s<>\\]+)*\.(?:m3u8|mp4)[^"'\s<>]*)/gi;
    while ((m = re.exec(html))) {
      var u = m[1].replace(/\\\//g, '/').replace(/\\u0026/g, '&');
      if (found.indexOf(u) === -1) found.push(u);
    }
    return found.slice(0, 3).map(function (u) {
      return {
        name: name, title: label, url: u,
        quality: /1080/.test(u) ? '1080p' : /720/.test(u) ? '720p' : /480/.test(u) ? '480p' : 'Auto',
        headers: { Referer: embed }
      };
    });
  }).catch(function () { return []; });
}

function runSite(site, titles, mediaType, season, episode) {
  return findSeries(site, titles, season).then(function (series) {
    if (!series) { log(site.name + ': judul tidak ketemu di pencarian'); return null; }
    if (mediaType === 'movie') return series;
    return findEpisode(site, series, episode).then(function (ep) {
      if (!ep) log(site.name + ': judul ketemu, episode ' + episode + ' tidak ketemu');
      return ep;
    });
  }).then(function (page) {
    if (!page) return [];
    return getText(page, { Referer: site.base }).then(function (html) {
      var embeds = collectEmbeds(html, site.base).slice(0, 6);
      if (!embeds.length) { log(site.name + ': halaman episode ketemu, embed/iframe kosong'); return []; }
      var label = titles[0] + (mediaType === 'movie' ? '' : ' E' + episode) + ' (Sub Indo)';
      return Promise.all(embeds.map(function (e) { return resolveEmbed(e, label, site.name); })).then(function (lists) {
        var all = [].concat.apply([], lists);
        if (!all.length) log(site.name + ': ' + embeds.length + ' embed ketemu, link video gagal diambil');
        return all;
      });
    });
  });
}

// ---------- entry point Nuvio ----------
function getStreams(tmdbId, mediaType, season, episode) {
  LOG = [];
  log('Provider jalan. id=' + tmdbId + ' ' + mediaType + ' S' + season + 'E' + episode);
  return getTitles(tmdbId, mediaType).then(function (titles) {
    log('Judul dicari: ' + (titles.join(' | ') || '(KOSONG)'));
    if (!titles.length) return [];
    return Promise.all(SITES.map(function (s) {
      return withTimeout(runSite(s, titles, mediaType, season || 1, episode || 1), 40000)
        .catch(function (e) { log(s.name + ': error ' + (e && e.message)); return []; });
    })).then(function (lists) { return [].concat.apply([], lists); });
  }).catch(function (e) {
    log('Error umum: ' + (e && e.message));
    return [];
  }).then(function (streams) {
    if (!streams.length && DEBUG) {
      // Nuvio hanya menampilkan "name", jadi laporan ditaruh di name (maks 4 item)
      var groups = 4, per = Math.max(1, Math.ceil(LOG.length / groups)), out = [];
      for (var i = 0; i < LOG.length; i += per) {
        out.push({
          name: LOG.slice(i, i + per).join('  \u2022  '),
          title: LOG.slice(i, i + per).join('  \u2022  '),
          url: 'https://example.com/debug' + out.length,
          quality: 'DEBUG'
        });
      }
      return out;
    }
    return streams;
  });
}

module.exports = { getStreams: getStreams };
if (typeof global !== 'undefined') global.getStreams = getStreams;
