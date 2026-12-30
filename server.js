import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dns from "node:dns/promises";
import net from "node:net";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 3000;
const TMDB_TOKEN = process.env.TMDB_ACCESS_TOKEN || "";
const TMDB_KEY = process.env.TMDB_API_KEY || "";
const DEFAULT_REGION = process.env.DEFAULT_REGION || "CN";
const TMDB_BASE = "https://api.themoviedb.org/3";

app.use(express.json({ limit: "2mb" }));
app.use(express.static(path.join(__dirname, "public"), { maxAge: "1h", index: "index.html" }));

const tmdbConfigured = () => Boolean(TMDB_TOKEN || TMDB_KEY);

async function tmdb(pathname, params = {}) {
  if (!tmdbConfigured()) { const e = new Error("TMDB 未配置"); e.code = "TMDB_NOT_CONFIGURED"; throw e; }
  const url = new URL(TMDB_BASE + pathname);
  url.searchParams.set("language", "zh-CN");
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "" && v !== null) url.searchParams.set(k, String(v));
  if (!TMDB_TOKEN && TMDB_KEY) url.searchParams.set("api_key", TMDB_KEY);
  const headers = { accept: "application/json" };
  if (TMDB_TOKEN) headers.authorization = `Bearer ${TMDB_TOKEN}`;
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 10000);
  try {
    const r = await fetch(url, { headers, signal: ctrl.signal });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(data.status_message || `TMDB 请求失败 (${r.status})`); e.status = r.status; throw e; }
    return data;
  } finally { clearTimeout(t); }
}

function mapTmdbItem(x, forcedType) {
  const type = forcedType || x.media_type || (x.title ? "movie" : "tv");
  return {
    id: `tmdb-${type}-${x.id}`, tmdbId: x.id, mediaType: type,
    title: x.title || x.name || "未命名",
    originalTitle: x.original_title || x.original_name || "",
    poster: x.poster_path ? `https://image.tmdb.org/t/p/w500${x.poster_path}` : "",
    backdrop: x.backdrop_path ? `https://image.tmdb.org/t/p/w1280${x.backdrop_path}` : "",
    year: String(x.release_date || x.first_air_date || "").slice(0, 4),
    rating: x.vote_average ? Number(x.vote_average).toFixed(1) : "",
    overview: x.overview || "",
    category: type === "movie" ? "电影" : "电视剧",
    popularity: x.popularity || 0,
    source: "TMDB",
  };
}
const mapList = (data, type) => (data.results || []).filter(x => x.media_type !== "person").map(x => mapTmdbItem(x, type));

function fail(res, e) {
  if (e.code === "TMDB_NOT_CONFIGURED") return res.status(503).json({ ok: false, error: "TMDB 未配置，请在环境变量设置 TMDB_ACCESS_TOKEN 或 TMDB_API_KEY", configured: false });
  res.status(e.status || 502).json({ ok: false, error: e.message || "请求失败" });
}

app.get("/health", (req, res) => res.json({ ok: true, service: "cinefinder", tmdbConfigured: tmdbConfigured(), time: new Date().toISOString() }));
app.get("/api/health", (req, res) => res.json({ ok: true, service: "cinefinder", tmdbConfigured: tmdbConfigured(), time: new Date().toISOString() }));
app.get("/api/config", (req, res) => res.json({ ok: true, tmdbConfigured: tmdbConfigured(), defaultRegion: DEFAULT_REGION, zeroPresetSources: true }));

app.get("/api/trending", async (req, res) => {
  try { const d = await tmdb("/trending/all/week", { region: DEFAULT_REGION }); res.json({ ok: true, items: mapList(d) }); }
  catch (e) { fail(res, e); }
});

app.get("/api/home", async (req, res) => {
  if (!tmdbConfigured()) return res.json({ ok: true, configured: false, hero: [], trending: [], latest: [], popular: [] });
  try {
    const [tr, np, pop, tv] = await Promise.allSettled([
      tmdb("/trending/all/week", { region: DEFAULT_REGION }),
      tmdb("/movie/now_playing", { region: DEFAULT_REGION }),
      tmdb("/movie/popular", { region: DEFAULT_REGION }),
      tmdb("/tv/popular", {}),
    ]);
    const get = (r, t) => r.status === "fulfilled" ? mapList(r.value, t) : [];
    const trending = get(tr);
    res.json({ ok: true, configured: true, hero: trending.slice(0, 6), trending, latest: get(np, "movie"), popular: [...get(pop, "movie"), ...get(tv, "tv")] });
  } catch (e) { fail(res, e); }
});

app.get("/api/search", async (req, res) => {
  const q = String(req.query.q || req.query.query || "").trim();
  if (!q) return res.json({ ok: true, items: [] });
  try { const d = await tmdb("/search/multi", { query: q, include_adult: "false" }); res.json({ ok: true, items: mapList(d) }); }
  catch (e) { fail(res, e); }
});

app.get("/api/discover", async (req, res) => {
  const type = req.query.type === "tv" ? "tv" : "movie";
  const sortMap = { latest: type === "movie" ? "primary_release_date.desc" : "first_air_date.desc", popular: "popularity.desc", rating: "vote_average.desc" };
  const params = { sort_by: sortMap[req.query.sort] || "popularity.desc", page: req.query.page || 1, "vote_count.gte": req.query.sort === "rating" ? 100 : undefined };
  if (req.query.year) params[type === "movie" ? "primary_release_year" : "first_air_release_year"] = req.query.year;
  if (req.query.genre) params.with_genres = req.query.genre;
  if (req.query.region || req.query.area) params.with_origin_country = req.query.region || req.query.area;
  try { const d = await tmdb(`/discover/${type}`, params); res.json({ ok: true, items: mapList(d, type), page: d.page, totalPages: d.total_pages }); }
  catch (e) { fail(res, e); }
});

app.get("/api/details/:type/:id", async (req, res) => {
  const type = req.params.type === "tv" ? "tv" : "movie";
  try {
    const d = await tmdb(`/${type}/${encodeURIComponent(req.params.id)}`, { append_to_response: "credits,recommendations,videos" });
    const item = mapTmdbItem(d, type);
    item.genres = (d.genres || []).map(g => g.name);
    item.area = (d.production_countries || []).map(c => c.name).join(" / ") || (d.origin_country || []).join(" / ");
    item.runtime = d.runtime || (d.episode_run_time || [])[0] || "";
    item.cast = (d.credits?.cast || []).slice(0, 12).map(c => ({ name: c.name, character: c.character || "", avatar: c.profile_path ? `https://image.tmdb.org/t/p/w185${c.profile_path}` : "" }));
    item.related = mapList(d.recommendations || { results: [] }, type);
    if (type === "tv" && d.seasons) item.seasons = d.seasons.filter(s => s.season_number > 0).map(s => ({ season: s.season_number, name: s.name, episodes: s.episode_count }));
    res.json({ ok: true, item });
  } catch (e) { fail(res, e); }
});

// ---- 官方平台跳转（仅搜索链接，不绕会员/版权）----
export function officialLinks(q) {
  const e = encodeURIComponent(q || "");
  return [
    { name: "爱奇艺", url: `https://so.iqiyi.com/so/q_${e}` },
    { name: "腾讯视频", url: `https://v.qq.com/x/search/?q=${e}` },
    { name: "优酷", url: `https://so.youku.com/search_video/q_${e}` },
    { name: "哔哩哔哩", url: `https://search.bilibili.com/all?keyword=${e}` },
    { name: "芒果TV", url: `https://so.mgtv.com/so/k-${e}` },
  ];
}
app.get("/api/official-links", (req, res) => res.json({ ok: true, links: officialLinks(String(req.query.q || "")) }));
app.get("/api/unified-search", async (req, res) => {
  const q = String(req.query.q || "").trim();
  let items = [];
  if (q && tmdbConfigured()) { try { items = mapList(await tmdb("/search/multi", { query: q, include_adult: "false" })); } catch {} }
  res.json({ ok: true, items, officialLinks: officialLinks(q), note: "零预置源：订阅源由用户在「我的」中自行添加，浏览器端合并搜索。" });
});
app.get("/api/source-catalog", (req, res) => res.json({ ok: true, items: [], note: "零预置源，请在「我的」添加自己的订阅地址。" }));

// ---- 订阅代理：防 SSRF ----
function isPrivateIp(ip) {
  if (!ip) return true;
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || a >= 224;
  }
  const v = ip.toLowerCase();
  return v === "::1" || v.startsWith("fe80") || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("::ffff:127.") || v.startsWith("::ffff:10.") || v.startsWith("::ffff:192.168.");
}
async function assertPublicUrl(raw) {
  let u; try { u = new URL(raw); } catch { throw new Error("订阅地址格式不正确"); }
  if (!["http:", "https:"].includes(u.protocol)) throw new Error("只支持 http/https 订阅地址");
  const host = u.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local") || host === "metadata.google.internal") throw new Error("不允许访问本地/内网地址");
  if (net.isIP(host)) { if (isPrivateIp(host)) throw new Error("不允许访问私网 IP"); return u; }
  const records = await dns.lookup(host, { all: true }).catch(() => { throw new Error("订阅域名解析失败"); });
  if (!records.length || records.some(r => isPrivateIp(r.address))) throw new Error("不允许访问私网地址");
  return u;
}

app.get("/api/proxy", async (req, res) => {
  const raw = String(req.query.url || "");
  if (!raw) return res.status(400).json({ ok: false, error: "缺少 url 参数" });
  const probe = String(req.query.probe || "") === "1";
  try {
    let current = await assertPublicUrl(raw);
    let response;
    for (let hop = 0; hop < 4; hop++) {
      const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 10000);
      try {
        response = await fetch(current, { redirect: "manual", signal: ctrl.signal, headers: probe
          ? { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1", accept: "*/*", referer: current.origin + "/", range: "bytes=0-65535" }
          : { "user-agent": "CineFinder/2.0 (+personal subscription fetcher)", accept: "*/*" } });
      } finally { clearTimeout(t); }
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const loc = response.headers.get("location");
        if (!loc) break;
        current = await assertPublicUrl(new URL(loc, current).toString());
        continue;
      }
      break;
    }
    if (probe) {
      let head = Buffer.alloc(0);
      try {
        const reader = response.body.getReader(); const chunks = []; let total = 0;
        for (;;) { const { done, value } = await reader.read(); if (done) break;
          chunks.push(Buffer.from(value)); total += value.length;
          if (total >= 65536) { await reader.cancel(); break; } }
        head = Buffer.concat(chunks).subarray(0, 65536);
      } catch {}
      return res.json({ ok: true, probe: true, status: response.status,
        contentType: response.headers.get("content-type") || "",
        finalUrl: current.toString(),
        headText: head.subarray(0, 4096).toString("utf8"),
        headB64: head.subarray(0, 64).toString("base64") });
    }
    if (!response.ok) return res.status(502).json({ ok: false, error: `订阅源返回 ${response.status}` });
    const MAX = 5 * 1024 * 1024;
    const reader = response.body.getReader(); const chunks = []; let total = 0;
    for (;;) { const { done, value } = await reader.read(); if (done) break; total += value.length; if (total > MAX) { await reader.cancel(); return res.status(413).json({ ok: false, error: "订阅内容超过 5MB 上限" }); } chunks.push(value); }
    const buf = Buffer.concat(chunks);
    res.set("content-type", response.headers.get("content-type") || "text/plain; charset=utf-8");
    res.set("cache-control", "no-store");
    res.send(buf);
  } catch (e) {
    const msg = e.name === "AbortError" ? "拉取订阅超时（10 秒）" : (e.message || "拉取订阅失败");
    res.status(400).json({ ok: false, error: msg });
  }
});

// ---- 按需视频流代理（与 Worker 版等价，仅滑音量且源无 CORS 时启用）----
const STREAM_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
function rewriteM3u8(text, baseUrl) {
  const wrap = (u) => { try { return "/api/stream?url=" + encodeURIComponent(new URL(u, baseUrl).toString()); } catch { return u; } };
  return text.split(/\r?\n/).map((line) => {
    const t = line.trim();
    if (!t) return line;
    if (t.startsWith("#")) return line.replace(/URI="([^"]+)"/g, (m, u) => `URI="${wrap(u)}"`);
    return wrap(t);
  }).join("\n");
}
app.get("/api/stream", async (req, res) => {
  const raw = String(req.query.url || "");
  if (!raw) return res.status(400).json({ ok: false, error: "缺少 url 参数" });
  try {
    let current = await assertPublicUrl(raw);
    let response;
    for (let hop = 0; hop < 5; hop++) {
      const headers = { "user-agent": STREAM_UA, accept: "*/*", referer: current.origin + "/" };
      if (req.headers.range) headers.range = req.headers.range;
      response = await fetch(current, { redirect: "manual", headers });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const loc = response.headers.get("location");
        if (!loc) break;
        try { response.body && response.body.cancel(); } catch {}
        current = await assertPublicUrl(new URL(loc, current).toString());
        continue;
      }
      break;
    }
    res.set("access-control-allow-origin", "*");
    res.set("access-control-expose-headers", "content-length, content-range, accept-ranges");
    res.set("cache-control", "no-store");
    const ct = response.headers.get("content-type") || "";
    const looksM3u8 = /mpegurl/i.test(ct) || /\.m3u8(\?|$)/i.test(current.pathname + current.search);
    if (looksM3u8 && response.ok) {
      const text = await response.text();
      if (text.length > 4 * 1024 * 1024) return res.status(413).json({ ok: false, error: "播放列表过大" });
      if (text.includes("#EXTM3U")) {
        res.set("content-type", "application/vnd.apple.mpegurl; charset=utf-8");
        return res.send(rewriteM3u8(text, current.toString()));
      }
      res.status(response.status).set("content-type", ct || "text/plain; charset=utf-8");
      return res.send(text);
    }
    for (const h of ["content-type", "content-length", "content-range", "accept-ranges"]) {
      const v = response.headers.get(h); if (v) res.set(h, v);
    }
    if (!response.headers.get("accept-ranges")) res.set("accept-ranges", "bytes");
    res.status(response.status);
    if (!response.body) return res.end();
    const reader = response.body.getReader();
    req.on("close", () => { try { reader.cancel(); } catch {} });
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!res.write(Buffer.from(value))) await new Promise(r => res.once("drain", r));
    }
    res.end();
  } catch (e) {
    if (!res.headersSent) res.status(502).json({ ok: false, error: e.message || "流代理失败" });
    else try { res.end(); } catch {}
  }
});

app.get("*", (req, res, next) => {
  if (req.path.startsWith("/api/")) return res.status(404).json({ ok: false, error: "接口不存在" });
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

if (!process.env.VERCEL) {
  app.listen(PORT, () => console.log(`CineFinder running at http://localhost:${PORT}`));
}
export default app;
