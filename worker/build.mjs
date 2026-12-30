// 把 public/index.html 内嵌进 Worker，生成可直接部署的 worker/worker.js
// 用法：node worker/build.mjs（在仓库根目录或任意目录均可）
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const html = readFileSync(join(root, "public", "index.html"), "utf8");
const src = readFileSync(join(here, "src.js"), "utf8");
if (!src.includes("__INDEX_HTML_JSON__")) throw new Error("src.js 缺少 __INDEX_HTML_JSON__ 占位符");
const out = src.replace("__INDEX_HTML_JSON__", JSON.stringify(html));
writeFileSync(join(here, "worker.js"), out);
console.log(`worker/worker.js 已生成：${Buffer.byteLength(out)} 字节（内嵌 index.html ${Buffer.byteLength(html)} 字节）`);
