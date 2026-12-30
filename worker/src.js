// CineFinder Cloudflare Worker 版入口（与 server.js 接口等价，零预置源）
// public/index.html 由 worker/build.mjs 在构建时内嵌到下面占位符，勿手抄。
const INDEX_HTML = __INDEX_HTML_JSON__;

const TMDB_BASE = "https://api.themoviedb.org/3";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function ctx(env) {
  return {
    token: env.TMDB_ACCESS_TOKEN || "",
    key: env.TMDB_API_KEY || "",
    region: env.DEFAULT_REGION || "CN",
  };
}
const tmdbConfigured = (c) => Boolean(c.token || c.key);

async function tmdb(c, pathname, params = {}) {
  if (!tmdbConfigured(c)) { const e = new Error("TMDB 未配置"); e.code = "TMDB_NOT_CONFIGURED"; throw e; }
  const url = new URL(TMDB_BASE + pathname);
  url.searchParams.set("language", "zh-CN");
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "" && v !== null) url.searchParams.set(k, String(v));
  if (!c.token && c.key) url.searchParams.set("api_key", c.key);
  const headers = { accept: "application/json" };
  if (c.token) headers.authorization = `Bearer ${c.token}`;
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(10000) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(data.status_message || `TMDB 请求失败 (${r.status})`); e.status = r.status; throw e; }
  return data;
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

function fail(e) {
  if (e.code === "TMDB_NOT_CONFIGURED") return json({ ok: false, error: "TMDB 未配置，请在环境变量设置 TMDB_ACCESS_TOKEN 或 TMDB_API_KEY", configured: false }, 503);
  return json({ ok: false, error: e.message || "请求失败" }, e.status || 502);
}

function officialLinks(q) {
  const e = encodeURIComponent(q || "");
  return [
    { name: "爱奇艺", url: `https://so.iqiyi.com/so/q_${e}` },
    { name: "腾讯视频", url: `https://v.qq.com/x/search/?q=${e}` },
    { name: "优酷", url: `https://so.youku.com/search_video/q_${e}` },
    { name: "哔哩哔哩", url: `https://search.bilibili.com/all?keyword=${e}` },
    { name: "芒果TV", url: `https://so.mgtv.com/so/k-${e}` },
  ];
}

// ---- 订阅代理防 SSRF ----
// Workers 里没有 dns.lookup，无法做解析后 IP 校验；这里拦截主机名与 IP 字面量
// （含私网/回环/链路本地/云元数据），重定向逐跳复检。Cloudflare fetch 本身
// 也不会连到内网地址。差异已在 README 注明。
function isPrivateIpLiteral(host) {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  const v4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 169 && b === 254) || a >= 224;
  }
  // 十进制/十六进制整数形式的 IPv4（如 2130706433、0x7f000001）
  if (/^\d+$/.test(h) || /^0x[0-9a-f]+$/.test(h)) return true;
  if (h.includes(":")) {
    return h === "::1" || h === "::" || h.startsWith("fe80") || h.startsWith("fc") ||
      h.startsWith("fd") || h.startsWith("::ffff:127.") || h.startsWith("::ffff:10.") ||
      h.startsWith("::ffff:192.168.") || h.startsWith("::ffff:169.254.");
  }
  return false;
}

function assertPublicUrl(raw) {
  let u; try { u = new URL(raw); } catch { throw new Error("订阅地址格式不正确"); }
  if (!["http:", "https:"].includes(u.protocol)) throw new Error("只支持 http/https 订阅地址");
  const host = u.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") ||
      host === "metadata.google.internal" || host === "metadata.google") {
    throw new Error("不允许访问本地/内网地址");
  }
  if (isPrivateIpLiteral(host)) throw new Error("不允许访问私网 IP");
  return u;
}

async function handleProxy(url) {
  const raw = url.searchParams.get("url") || "";
  if (!raw) return json({ ok: false, error: "缺少 url 参数" }, 400);
  const probe = url.searchParams.get("probe") === "1";
  try {
    let current = assertPublicUrl(raw);
    let response;
    for (let hop = 0; hop < 4; hop++) {
      response = await fetch(current, {
        redirect: "manual",
        signal: AbortSignal.timeout(probe ? 8000 : 10000),
        headers: probe
          ? { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
              accept: "*/*", referer: current.origin + "/", range: "bytes=0-65535" }
          : { "user-agent": "CineFinder/2.0 (+personal subscription fetcher)", accept: "*/*" },
      });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const loc = response.headers.get("location");
        if (!loc) break;
        current = assertPublicUrl(new URL(loc, current).toString());
        continue;
      }
      break;
    }
    if (probe) {
      // 轻量可用性检测：只读头部 64KB，不整集下载
      let head = new Uint8Array(0);
      try {
        const reader = response.body.getReader(); const chunks = []; let total = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value); total += value.length;
          if (total >= 65536) { await reader.cancel(); break; }
        }
        head = new Uint8Array(Math.min(total, 65536)); let off = 0;
        for (const ch of chunks) { const part = ch.subarray(0, head.length - off); head.set(part, off); off += part.length; if (off >= head.length) break; }
      } catch {}
      const headText = new TextDecoder("utf-8", { fatal: false }).decode(head.subarray(0, 4096));
      let bin = ""; for (const b of head.subarray(0, 64)) bin += String.fromCharCode(b);
      return json({ ok: true, probe: true, status: response.status,
        contentType: response.headers.get("content-type") || "",
        finalUrl: current.toString(), headText, headB64: btoa(bin) });
    }
    if (!response.ok) return json({ ok: false, error: `订阅源返回 ${response.status}` }, 502);
    const MAX = 5 * 1024 * 1024;
    const reader = response.body.getReader();
    const chunks = []; let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > MAX) { await reader.cancel(); return json({ ok: false, error: "订阅内容超过 5MB 上限" }, 413); }
      chunks.push(value);
    }
    const buf = new Uint8Array(total);
    let off = 0; for (const ch of chunks) { buf.set(ch, off); off += ch.length; }
    return new Response(buf, {
      headers: {
        "content-type": response.headers.get("content-type") || "text/plain; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  } catch (e) {
    const msg = (e.name === "TimeoutError" || e.name === "AbortError") ? "拉取订阅超时（10 秒）" : (e.message || "拉取订阅失败");
    return json({ ok: false, error: msg }, 400);
  }
}

// ---- 按需视频流代理（仅用户首次滑音量、源无 CORS 时启用）----
// 目的：让无 CORS 的跨域源经本站同源转发后可接入 WebAudio GainNode 调音。
// m3u8 内分片/密钥/子清单地址重写为本站代理；其他格式流式透传并转发 Range。
// 不默认启用，避免全量代理拖慢播放与消耗带宽。
const STREAM_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
function rewriteM3u8(text, baseUrl) {
  const wrap = (u) => {
    try { return "/api/stream?url=" + encodeURIComponent(new URL(u, baseUrl).toString()); }
    catch { return u; }
  };
  return text.split(/\r?\n/).map((line) => {
    const t = line.trim();
    if (!t) return line;
    if (t.startsWith("#")) {
      return line.replace(/URI="([^"]+)"/g, (m, u) => `URI="${wrap(u)}"`);
    }
    return wrap(t);
  }).join("\n");
}
async function handleStream(request, url) {
  const raw = url.searchParams.get("url") || "";
  if (!raw) return json({ ok: false, error: "缺少 url 参数" }, 400);
  try {
    let current = assertPublicUrl(raw);
    let response;
    const range = request.headers.get("range");
    for (let hop = 0; hop < 5; hop++) {
      const headers = { "user-agent": STREAM_UA, accept: "*/*", referer: current.origin + "/" };
      if (range) headers.range = range;
      response = await fetch(current, { redirect: "manual", headers });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const loc = response.headers.get("location");
        if (!loc) break;
        try { response.body && response.body.cancel(); } catch {}
        current = assertPublicUrl(new URL(loc, current).toString());
        continue;
      }
      break;
    }
    const ct = response.headers.get("content-type") || "";
    const looksM3u8 = /mpegurl/i.test(ct) || /\.m3u8(\?|$)/i.test(current.pathname + current.search);
    const cors = {
      "access-control-allow-origin": "*",
      "access-control-expose-headers": "content-length, content-range, accept-ranges",
      "cache-control": "no-store",
    };
    if (looksM3u8 && response.ok) {
      const text = await response.text();
      if (text.length > 4 * 1024 * 1024) return json({ ok: false, error: "播放列表过大" }, 413);
      if (text.includes("#EXTM3U")) {
        return new Response(rewriteM3u8(text, current.toString()), {
          headers: { ...cors, "content-type": "application/vnd.apple.mpegurl; charset=utf-8" },
        });
      }
      return new Response(text, { status: response.status, headers: { ...cors, "content-type": ct || "text/plain; charset=utf-8" } });
    }
    const headers = { ...cors };
    for (const h of ["content-type", "content-length", "content-range", "accept-ranges"]) {
      const v = response.headers.get(h);
      if (v) headers[h] = v;
    }
    if (!headers["accept-ranges"]) headers["accept-ranges"] = "bytes";
    return new Response(response.body, { status: response.status, headers });
  } catch (e) {
    return json({ ok: false, error: e.message || "流代理失败" }, 502);
  }
}

async function handleApi(request, env, url) {
  const c = ctx(env);
  const p = url.pathname;
  const q = url.searchParams;

  if (p === "/health" || p === "/api/health") {
    return json({ ok: true, service: "cinefinder", tmdbConfigured: tmdbConfigured(c), time: new Date().toISOString() });
  }
  if (p === "/api/config") {
    return json({ ok: true, tmdbConfigured: tmdbConfigured(c), region: c.region, defaultRegion: c.region, zeroPresetSources: true });
  }
  if (p === "/api/trending") {
    try { return json({ ok: true, items: mapList(await tmdb(c, "/trending/all/week", { region: c.region })) }); }
    catch (e) { return fail(e); }
  }
  if (p === "/api/home") {
    if (!tmdbConfigured(c)) return json({ ok: true, configured: false, hero: [], trending: [], latest: [], popular: [] });
    const [tr, np, pop, tv] = await Promise.allSettled([
      tmdb(c, "/trending/all/week", { region: c.region }),
      tmdb(c, "/movie/now_playing", { region: c.region }),
      tmdb(c, "/movie/popular", { region: c.region }),
      tmdb(c, "/tv/popular", {}),
    ]);
    const get = (r, t) => r.status === "fulfilled" ? mapList(r.value, t) : [];
    const trending = get(tr);
    return json({ ok: true, configured: true, hero: trending.slice(0, 6), trending, latest: get(np, "movie"), popular: [...get(pop, "movie"), ...get(tv, "tv")] });
  }
  if (p === "/api/search") {
    const term = String(q.get("q") || q.get("query") || "").trim();
    if (!term) return json({ ok: true, items: [] });
    try { return json({ ok: true, items: mapList(await tmdb(c, "/search/multi", { query: term, include_adult: "false" })) }); }
    catch (e) { return fail(e); }
  }
  if (p === "/api/discover") {
    const type = q.get("type") === "tv" ? "tv" : "movie";
    const sortMap = { latest: type === "movie" ? "primary_release_date.desc" : "first_air_date.desc", popular: "popularity.desc", rating: "vote_average.desc" };
    const params = { sort_by: sortMap[q.get("sort")] || "popularity.desc", page: q.get("page") || 1, "vote_count.gte": q.get("sort") === "rating" ? 100 : undefined };
    if (q.get("year")) params[type === "movie" ? "primary_release_year" : "first_air_release_year"] = q.get("year");
    if (q.get("genre")) params.with_genres = q.get("genre");
    if (q.get("region") || q.get("area")) params.with_origin_country = q.get("region") || q.get("area");
    try {
      const d = await tmdb(c, `/discover/${type}`, params);
      return json({ ok: true, items: mapList(d, type), page: d.page, totalPages: d.total_pages });
    } catch (e) { return fail(e); }
  }
  const detailMatch = p.match(/^\/api\/details\/(movie|tv)\/(.+)$/);
  if (detailMatch) {
    const type = detailMatch[1];
    try {
      const d = await tmdb(c, `/${type}/${encodeURIComponent(decodeURIComponent(detailMatch[2]))}`, { append_to_response: "credits,recommendations,videos" });
      const item = mapTmdbItem(d, type);
      item.genres = (d.genres || []).map(g => g.name);
      item.area = (d.production_countries || []).map(x => x.name).join(" / ") || (d.origin_country || []).join(" / ");
      item.runtime = d.runtime || (d.episode_run_time || [])[0] || "";
      item.cast = (d.credits?.cast || []).slice(0, 12).map(x => ({ name: x.name, character: x.character || "", avatar: x.profile_path ? `https://image.tmdb.org/t/p/w185${x.profile_path}` : "" }));
      item.related = mapList(d.recommendations || { results: [] }, type);
      if (type === "tv" && d.seasons) item.seasons = d.seasons.filter(s => s.season_number > 0).map(s => ({ season: s.season_number, name: s.name, episodes: s.episode_count }));
      return json({ ok: true, item });
    } catch (e) { return fail(e); }
  }
  if (p === "/api/official-links") return json({ ok: true, links: officialLinks(String(q.get("q") || "")) });
  if (p === "/api/unified-search") {
    const term = String(q.get("q") || "").trim();
    let items = [];
    if (term && tmdbConfigured(c)) { try { items = mapList(await tmdb(c, "/search/multi", { query: term, include_adult: "false" })); } catch {} }
    return json({ ok: true, items, officialLinks: officialLinks(term), note: "零预置源：订阅源由用户在「我的」中自行添加，浏览器端合并搜索。" });
  }
  if (p === "/api/source-catalog") return json({ ok: true, items: [], note: "零预置源，请在「我的」添加自己的订阅地址。" });
  if (p === "/api/proxy") return handleProxy(url);
  if (p === "/api/stream") return handleStream(request, url);
  return json({ ok: false, error: "接口不存在" }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health" || url.pathname.startsWith("/api/")) {
      return handleApi(request, env, url);
    }
    return new Response(INDEX_HTML, {
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=3600" },
    });
  },
};
