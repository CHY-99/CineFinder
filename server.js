import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { API_SITES } from "./sources.js";
const app=express(), root=path.dirname(fileURLToPath(import.meta.url));
const REGION=process.env.DEFAULT_REGION||"CN";
const BASE="https://api.themoviedb.org/3";
app.use(express.static(path.join(root,"public")));
async function tmdb(endpoint,params={}){
 if(!process.env.TMDB_ACCESS_TOKEN&&!process.env.TMDB_API_KEY){const e=new Error("请先在部署环境配置 TMDB_ACCESS_TOKEN 或 TMDB_API_KEY");e.status=503;throw e;}
 const u=new URL(BASE+endpoint);
 Object.entries({language:"zh-CN",region:REGION,...params}).forEach(([k,v])=>{if(v!==undefined&&v!==null&&v!=="")u.searchParams.set(k,String(v));});
 const headers={accept:"application/json"};
 if(process.env.TMDB_ACCESS_TOKEN)headers.Authorization="Bearer "+process.env.TMDB_ACCESS_TOKEN;else u.searchParams.set("api_key",process.env.TMDB_API_KEY);
 const r=await fetch(u,{headers}),data=await r.json().catch(()=>({}));
 if(!r.ok){const e=new Error(data.status_message||"TMDB 请求失败");e.status=r.status;throw e;}return data;
}
app.get("/api/config",(_q,s)=>s.json({region:REGION,tmdbConfigured:!!(process.env.TMDB_ACCESS_TOKEN||process.env.TMDB_API_KEY)}));
app.get("/api/sources",(_q,s)=>s.json({sources:Object.entries(API_SITES).map(([id,v])=>({id,name:v.name}))}));
app.get("/api/source-catalog",async(q,s)=>{
 const keyword=String(q.query.q||"").trim();
 const latest=q.query.latest==="1";
 if(!keyword&&!latest)return s.status(400).json({error:"请输入搜索关键词"});
 const jobs=Object.entries(API_SITES).map(async([id,site])=>{
  try{
   const u=new URL(site.api);
   u.searchParams.set("ac","list");
   u.searchParams.set("at","json");
   u.searchParams.set("pg","1");
   u.searchParams.set("pagesize","20");
   if(keyword)u.searchParams.set("wd",keyword);
   const r=await fetch(u,{signal:AbortSignal.timeout(8000),headers:{accept:"application/json"}});
   if(!r.ok)throw new Error("HTTP "+r.status);
   const data=await r.json();
   const rows=Array.isArray(data.list)?data.list:[];
   return {id,name:site.name,ok:true,items:rows.map(v=>({id:v.vod_id,title:v.vod_name,year:v.vod_year,area:v.vod_area,type:v.type_name,poster:v.vod_pic,remarks:v.vod_remarks,source:site.name,sourceId:id})).filter(v=>v.title)};
  }catch(e){return {id,name:site.name,ok:false,error:e.name==="TimeoutError"?"连接超时":"暂不可用",items:[]};}
 });
 const results=await Promise.all(jobs);
 const items=results.flatMap(x=>x.items);
 const seen=new Set();
 const unique=items.filter(x=>{const k=(x.title||"").replace(/[\\s·•：:]/g,"").toLowerCase()+"|"+(x.year||"");if(seen.has(k))return false;seen.add(k);return true;});
 s.json({total:unique.length,sources:results.map(({id,name,ok,error,items})=>({id,name,ok,error,count:items.length})),items:unique});
});


app.get("/api/unified-search",async(q,s)=>{
 const keyword=String(q.query.q||"").trim();
 if(!keyword)return s.status(400).json({error:"请输入搜索关键词"});
 const tmdbJob=tmdb("/search/multi",{query:keyword,page:1,include_adult:"false"})
  .then(data=>({ok:true,items:(data.results||[]).filter(x=>x.media_type==="movie"||x.media_type==="tv").map(x=>({id:x.id,type:x.media_type,title:x.title||x.name,year:(x.release_date||x.first_air_date||"").slice(0,4),poster:x.poster_path?"https://image.tmdb.org/t/p/w500"+x.poster_path:null,overview:x.overview||"",rating:x.vote_average||null,source:"TMDB",kind:"tmdb"}))}))
  .catch(e=>({ok:false,error:e.message,items:[]}));
 const sourceJobs=Object.entries(API_SITES).map(async([id,site])=>{
  try{
   const u=new URL(site.api);u.searchParams.set("ac","list");u.searchParams.set("at","json");u.searchParams.set("pg","1");u.searchParams.set("pagesize","20");u.searchParams.set("wd",keyword);
   const r=await fetch(u,{signal:AbortSignal.timeout(8000),headers:{accept:"application/json"}});
   if(!r.ok)throw new Error("HTTP "+r.status);
   const data=await r.json();const rows=Array.isArray(data.list)?data.list:[];
   return {id,name:site.name,ok:true,items:rows.map(v=>({id:String(v.vod_id||""),title:v.vod_name,year:v.vod_year||"",area:v.vod_area||"",type:v.type_name||"",poster:v.vod_pic||null,remarks:v.vod_remarks||"",source:site.name,sourceId:id,kind:"catalog"})).filter(v=>v.title)};
  }catch(e){return {id,name:site.name,ok:false,error:e.name==="TimeoutError"?"连接超时":"暂不可用",items:[]};}
 });
 const [tmdbResult,sourceResults]=await Promise.all([tmdbJob,Promise.all(sourceJobs)]);
 const all=sourceResults.flatMap(x=>x.items);const seen=new Set();
 const catalog=all.filter(x=>{const k=(x.title||"").replace(/[\\s·•：:]/g,"").toLowerCase()+"|"+(x.year||"");if(seen.has(k))return false;seen.add(k);return true;});
 s.json({query:keyword,tmdb:tmdbResult,catalog,sources:sourceResults.map(({id,name,ok,error,items})=>({id,name,ok,error,count:items.length})),platforms:[
  {id:"iqiyi",name:"爱奇艺",url:"https://so.iqiyi.com/so/q_"+encodeURIComponent(keyword)},
  {id:"youku",name:"优酷",url:"https://www.soku.com/search_video/q_"+encodeURIComponent(keyword)},
  {id:"tencent",name:"腾讯视频",url:"https://v.qq.com/x/search/?q="+encodeURIComponent(keyword)},
  {id:"mgtv",name:"芒果TV",url:"https://so.mgtv.com/so?k="+encodeURIComponent(keyword)},
  {id:"bilibili",name:"哔哩哔哩",url:"https://search.bilibili.com/all?keyword="+encodeURIComponent(keyword)}
 ]});
});

app.get("/health",(_q,s)=>s.json({ok:true,service:"CineFinder"}));
app.get("/api/health",(_q,s)=>s.json({ok:true,service:"CineFinder"}));
app.get("/api/trending",async(q,s,n)=>{try{const m=["all","movie","tv"].includes(q.query.media)?q.query.media:"all";s.json(await tmdb("/trending/"+m+"/week",{page:q.query.page||1}));}catch(e){n(e);}});
app.get("/api/search",async(q,s,n)=>{try{const term=String(q.query.q||"").trim(),type=["multi","movie","tv","person"].includes(q.query.type)?q.query.type:"multi";if(!term)return s.status(400).json({error:"请输入搜索关键词"});s.json(await tmdb("/search/"+type,{query:term,page:q.query.page||1,include_adult:"false"}));}catch(e){n(e);}});
app.get("/api/details/:type/:id",async(q,s,n)=>{try{const t=["movie","tv"].includes(q.params.type)?q.params.type:null;if(!t||!/^\d+$/.test(q.params.id))return s.status(400).json({error:"无效条目"});const pair=await Promise.all([tmdb("/"+t+"/"+q.params.id,{append_to_response:"credits,videos"}),tmdb("/"+t+"/"+q.params.id+"/watch/providers")]);s.json({...pair[0],watchProviders:pair[1].results?.[REGION]||null});}catch(e){n(e);}});
app.get("*",(_q,s)=>s.sendFile(path.join(root,"public","index.html")));
app.use((e,_q,s,_n)=>{console.error(e.message);s.status(e.status||500).json({error:e.message||"服务器错误"});});
app.listen(process.env.PORT||3000,"0.0.0.0",()=>console.log("CineFinder listening; region="+REGION));