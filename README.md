# CineFinder

简体中文影视发现与搜索平台，默认地区 CN。通过 Node.js 服务端代理调用 TMDB，凭据不会暴露在浏览器。

## 当前功能
- 本周热门影视
- 电影、剧集、演员搜索
- 影视详情、简介、评分
- TMDB 返回的 CN 地区观看渠道信息（如有）
- 健康检查：/api/health

## 本地运行
需要 Node.js 20+。

```bash
npm install
cp .env.example .env
```

在 .env 设置 TMDB API Read Access Token（推荐）：

```env
TMDB_ACCESS_TOKEN=你的ReadAccessToken
DEFAULT_REGION=CN
PORT=3000
```

运行 npm start，打开 http://localhost:3000。

## 部署
使用支持 Node.js 20+ 的平台，安装命令 npm install，启动命令 npm start。设置 TMDB_ACCESS_TOKEN 与 DEFAULT_REGION=CN。真实密钥只能放在托管平台的环境变量/Secrets 中，禁止提交到 Git。

## 数据与合规
This product uses the TMDB API but is not endorsed or certified by TMDB.

影视元数据及观看渠道信息来自 TMDB。CineFinder 不托管影视文件，不抓取或分发未经授权的播放链接。实际观看渠道以服务商地区可用性为准。

## 后续计划
收藏与搜索历史、筛选排序、缓存与限流、更多合法授权元数据来源、部署平台适配和自动化测试。
## Altare App Hosting 部署

1. 登录 [Altare Console](https://console.altare.gg)。
2. 打开 Apps → New app → GitHub repository，连接 GitHub 并选择 `CHY-99/CineFinder` 的 `main` 分支。
3. Runtime 选择 Node.js（20 或更高版本）；Root directory 留空；Install command 为 `npm install`；Start command 为 `npm start`。
4. 在 Deployments → Settings → Variables 添加 `TMDB_ACCESS_TOKEN`（TMDB 的 API Read Access Token）以及 `DEFAULT_REGION=CN`。
5. 设置健康检查路径为 `/health`，然后创建/启动部署。Altare 会为应用分配 HTTPS 地址。

Altare 文档： https://docs.altare.gg/apps

注意：Altare 账号登录、GitHub App 安装和创建应用需要账号所有者在 Altare Console 中确认；不要把 Altare Token 或 TMDB 密钥提交到仓库。
