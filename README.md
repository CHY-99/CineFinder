# CineFinder

个人影视发现与播放 Web App：深色影院风，首页像爱奇艺 / 优酷 / 腾讯视频一样有大图轮播、热门推荐、最新上映、排行榜和分类海报墙。**零预置源**——不内置任何第三方资源站，内容全部来自你自己添加的订阅；官方平台内容跳转其官方 App / 网站。

## 功能

- **首页**：分类 chips（全部/电影/电视剧/动漫/综艺）、Hero 大图轮播（自动+滑动）、继续观看、热门推荐、最新上映、热门排行榜（大数字排名）、各分类海报行。
- **搜索**：一个搜索框同时搜全部订阅目录 + TVBox/AppleCMS 源接口 + TMDB，去重合并并标注来源；AI 智能理解「2024 科幻电影」「韩国悬疑剧」「周杰伦的电影」，自动拆年份/地区/类型/分类，条件以 chips 显示可点掉；热门词、搜索历史；底部官方平台跳转（爱奇艺/腾讯视频/优酷/B站/芒果TV）。
- **发现**：分类 + 地区 + 年份 + 类型 + 排序筛选，海报网格。
- **详情**：大图背景、海报、评分/年份/地区/类型、简介、演员、选集、收藏、相关推荐、官方平台跳转。
- **播放器**：直链 App 内播放（mp4/webm 原生，m3u8 用 hls.js，Safari 原生），全屏填充铺满无黑边（可切适应）；手势参考爱优腾：左右拖快进/快退 5–10 秒（松手跳转，气泡显示秒数和目标时间）、左滑亮度、右滑音量、长按 2 倍速、单击显隐顶/底栏（返回/标题/选集/暂停/下一集/进度/倍速/填充/锁屏/全屏）。自动记录观看历史与进度。
- **我的**：订阅管理（添加/刷新/启停/删除）、收藏、播放画面设置、清理缓存、TMDB 配置状态。
- 全平台响应式：手机底部导航（首页/搜索/发现/历史/我的），桌面顶部导航宽屏布局，安全区适配。

## 添加订阅

在「我的」里三种方式任选：粘贴订阅地址 URL、粘贴 JSON/M3U 文本、导入文件。订阅只存在你设备的浏览器 localStorage 里。远程地址经服务端 `/api/proxy` 拉取（防跨域，含 SSRF 防护：只允许 http/https、拦截 localhost/私网/云元数据、10 秒超时、5MB 上限）。

支持的格式：

1. **目录型 JSON**：数组或 `{"items":[...]}`，字段兼容 `title/name/vod_name`、`poster/pic/vod_pic/cover`、`year/vod_year`、`category/type/type_name`、`area/vod_area`、`rating/score`、`overview/vod_content`、`playUrl/url/vod_play_url`、`episodes`。示例见 `subscription-template.json`。
2. **Apple CMS JSON**：`{"list":[{"vod_name","vod_pic","vod_year","type_name","vod_area","vod_remarks","vod_content","vod_play_url",...}]}`，`vod_play_url` 的「集名$地址#集名$地址、线路用 $$$ 分隔」自动解析成选集。
3. **TVBox 配置**：`{"sites":[{"name","api","type"}]}`，每个 site 作为可搜索源（搜索走 `ac=list&at=json&wd=关键词`，首页最新走 `ac=list&at=json&pg=1`，经服务端代理）。
4. **M3U 播放列表**：`#EXTINF` + 直链，`group-title` 作分类，`tvg-logo` 作海报。

## 环境变量

| 变量 | 说明 |
|---|---|
| `TMDB_ACCESS_TOKEN` | TMDB API 读访问令牌（推荐）。配置后首页可用 TMDB 热门填充、搜索/详情带海报评分演员。 |
| `TMDB_API_KEY` | TMDB API Key（二选一，令牌优先）。 |
| `DEFAULT_REGION` | 默认地区，默认 `CN`。 |
| `PORT` | 本地/普通 Node 部署端口，默认 3000。 |

TMDB Key 申请：https://www.themoviedb.org/settings/api （个人使用免费）。Key 只从环境变量读，不写进代码和仓库。

## 本地运行

```bash
npm install
TMDB_ACCESS_TOKEN=你的令牌 npm start   # 不配 TMDB 也能跑，只是没有 TMDB 填充
# 打开 http://localhost:3000
```

## 部署到 Vercel（私人网页 App）

1. 把本仓库推到 GitHub（建议设为 Private）。
2. 打开 https://vercel.com → Add New → Project → Import 这个 GitHub 仓库，Framework Preset 选 Other，其余默认（仓库已含 `vercel.json`，请求转到 `server.js`）。
3. 在 Project Settings → Environment Variables 添加 `TMDB_ACCESS_TOKEN`（和可选 `DEFAULT_REGION=CN`）。
4. Deploy，完成后用分配的 `*.vercel.app` 地址打开；手机浏览器「添加到主屏幕」即可当 App 用。

注意：Vercel 免费版函数有执行时长限制，订阅代理已做 10 秒超时；订阅数据存在浏览器本地，换设备需重新添加。

## 部署到 Cloudflare Workers（免费，推荐）

Worker 版入口在 `worker/`：`worker/src.js` 是源码模板，`worker/build.mjs` 把 `public/index.html` 内嵌生成可直接部署的 `worker/worker.js`；接口与 `server.js` 等价，零预置源。

方式一，Workers Builds 连 GitHub 自动部署：

1. 先在本地或 CI 跑 `node worker/build.mjs` 生成最新 `worker/worker.js` 并提交（改了 `public/index.html` 或 `worker/src.js` 后要重新生成）。
2. Cloudflare 控制台 → Workers & Pages → Create → Import a repository，选本仓库；构建命令填 `node worker/build.mjs`，部署命令填 `npx wrangler deploy`（`wrangler.jsonc` 已配好：name=cinefinder、main=worker/worker.js、vars DEFAULT_REGION=CN、workers_dev=true）。
3. 部署完成后用 `https://cinefinder.<你的子域>.workers.dev` 打开；手机浏览器「添加到主屏幕」即可当 App 用。以后推 GitHub 自动重新部署。

方式二，本地 wrangler 手动部署：`node worker/build.mjs && npx wrangler deploy`。

TMDB Key 不要写进仓库：`npx wrangler secret put TMDB_ACCESS_TOKEN`，或在控制台 Worker → Settings → Variables 添加加密变量 `TMDB_ACCESS_TOKEN` / `TMDB_API_KEY`。没配 Key 时订阅照常能用，TMDB 接口返回中文未配置提示。

与 Node 版的差异：Workers 没有 `dns.lookup`，`/api/proxy` 的 SSRF 防护改为拦截 localhost/.local/.internal 主机名与私网/回环/链路本地/云元数据 IP 字面量（含整数形式 IP），重定向逐跳复检，10 秒超时、5MB 上限不变；Cloudflare fetch 本身也不会连到内网地址。

## 部署到普通 Node / Altare / NAS

任何能跑 Node ≥ 20 的环境都可以：

```bash
npm install --omit=dev
PORT=3000 TMDB_ACCESS_TOKEN=你的令牌 node server.js
```

Altare 等面板型平台：把仓库文件上传/拉取后，启动命令填 `node server.js`，在环境变量里加 `TMDB_ACCESS_TOKEN`，端口用平台分配的 `PORT`。飞牛 NAS 可用 Docker：`node:20-alpine` 镜像挂载本目录，命令 `sh -c "npm install --omit=dev && node server.js"`，映射 3000 端口，仅局域网/Tailscale 内访问即可。

## 接口一览

- `GET /health`、`GET /api/health` 健康检查
- `GET /api/config` TMDB 配置状态
- `GET /api/home` TMDB 首页聚合（trending + now_playing + popular）
- `GET /api/trending`、`GET /api/search?q=`、`GET /api/discover?type=&year=&genre=&sort=`、`GET /api/details/:type/:id` TMDB 代理
- `GET /api/proxy?url=` 拉取用户订阅/源接口（SSRF 防护、超时、大小上限）
- `GET /api/official-links?q=`、`GET /api/unified-search?q=` 官方平台搜索链接（+TMDB）

## 合规说明

- 零预置源：本项目不提供、不内置、不推荐任何第三方影视资源站地址；播放内容完全来自用户自行添加的订阅，用户应对其来源的合法性负责。
- 爱奇艺/腾讯视频/优酷/哔哩哔哩/芒果TV 等官方平台只提供官方搜索页跳转，不绕过会员、版权或访问限制。
- 个人使用，不上架应用商店。TMDB 数据遵循其 API 使用条款。
