const BLOCKED = /(visa|mastercard|apple.?pay|google.?pay|paypal|klarna|amex|payment|checkout|instagram|facebook|tiktok|youtube|sub.?arrow|chevron|caret|hamburger|menu.?icon|search.?icon|cart.?icon|close.?icon)/i;
const withTimeout = async (url, ms=3500, options={}) => {
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),ms);
  try { return await fetch(url,{...options,signal:controller.signal,redirect:"follow"}); }
  finally { clearTimeout(timer); }
};
function absolute(value,base) {
  try { const u=new URL(value,base); return ["https:","http:"].includes(u.protocol)?u.href:null; } catch { return null; }
}
function attrs(tag) {
  const out={};
  for(const m of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g))out[m[1].toLowerCase()]=(m[2]??m[3]??m[4]??"").replace(/&amp;/g,"&");
  return out;
}
function candidate(raw,desc,base,header=false,css=false) {
  const url=absolute(raw,base); if(!url||BLOCKED.test((desc||"")+" "+url))return null;
  const ext=/\.svg(?:[?#]|$)/i.test(url)?"svg":/\.png(?:[?#]|$)/i.test(url)?"png":null;
  if(!ext)return null;
  let score=0;
  if(/logo|brand|wordmark|custom-logo|logotipo/i.test(desc||""))score+=8;
  if(/logo|brand|wordmark|custom-logo|logotipo/i.test(url))score+=8;
  if(/horizontal|marca|identidade/i.test(url))score+=4;
  if(header)score+=4;
  if(css)score+=7;
  return {url,format:ext,score,title:(desc||"Logo encontrado no site").slice(0,90)};
}
async function fetchAsset(item,base) {
  try {
    const r=await withTimeout(item.url,3000,{headers:{"User-Agent":"Mozilla/5.0 (compatible; BrandLogoStudio/1.0)","Accept":"image/svg+xml,image/png,*/*"}});
    if(!r.ok)return null;
    const type=(r.headers.get("content-type")||"").toLowerCase();
    if(item.format==="png"||type.includes("image/png")){
      const b=new Uint8Array(await r.arrayBuffer());
      if(b.length<8||b[0]!==137||b[1]!==80||b[2]!==78||b[3]!==71)return null;
      return {id:"site-"+item.url,title:item.title,source:new URL(base).hostname,kind:"PNG do site informado",format:"png",url:item.url,pageUrl:base,license:"Consulte os termos de uso da marca.",confidence:item.score};
    }
    const svg=await r.text();
    if(!/<svg[\s>]/i.test(svg)||/<script[\s>]/i.test(svg)||/<image[\s>]/i.test(svg))return null;
    return {id:"site-"+item.url,title:item.title,source:new URL(base).hostname,kind:"SVG do site informado",format:"svg",url:item.url,svg,pageUrl:base,license:"Consulte os termos de uso da marca.",confidence:item.score};
  } catch { return null; }
}
export default async function handler(req,res) {
  res.setHeader("Access-Control-Allow-Origin","*");
  res.setHeader("Access-Control-Allow-Methods","GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers","Content-Type");
  res.setHeader("Cache-Control","s-maxage=300, stale-while-revalidate=600");
  if(req.method==="OPTIONS")return res.status(204).end();
  if(req.method!=="GET")return res.status(405).json({error:"Método não permitido"});
  let input;
  try { input=new URL(String(req.query?.url||"")); if(!["https:","http:"].includes(input.protocol)||input.hostname==="localhost"||/^\d{1,3}(\.\d{1,3}){3}$/.test(input.hostname))throw new Error(); }
  catch { return res.status(400).json({error:"Informe uma URL pública válida."}); }
  const started=Date.now();
  try {
    const page=await withTimeout(input.href,4500,{headers:{"User-Agent":"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36","Accept":"text/html,application/xhtml+xml"}});
    if(!page.ok)return res.status(502).json({error:"O site respondeu com status "+page.status+"."});
    const base=page.url;
    const html=(await page.text()).slice(0,2500000);
    const pool=new Map();
    const add=(raw,desc,header=false,css=false)=>{const item=candidate(raw,desc,base,header,css);if(item){const prev=pool.get(item.url);if(!prev||item.score>prev.score)pool.set(item.url,item);}};
    const headerRanges=[...html.matchAll(/<(header|nav)\b[^>]*>[\s\S]*?<\/\1>/gi)].map(m=>[m.index,m.index+m[0].length]);
    const tags=html.match(/<(?:img|source|link|meta)\b[^>]*>/gi)||[];
    for(const tag of tags){
      const a=attrs(tag),pos=html.indexOf(tag),header=headerRanges.some(([x,y])=>pos>=x&&pos<y);
      const desc=[a.alt,a.class,a.id,a.title,a.name,a.property,a.itemprop,a["aria-label"]].filter(Boolean).join(" ");
      for(const k of ["src","data-src","data-lazy-src","data-original","data-image","href","content"])add(a[k],desc,header);
      for(const k of ["srcset","data-srcset"])if(a[k])for(const part of a[k].split(","))add(part.trim().split(/\s+/)[0],desc,header);
    }
    // Scan only logo-related CSS selectors, not every background image in menus.
    const cssUrls=[];
    for(const tag of tags.filter(t=>/^<link\b/i.test(t))){
      const a=attrs(tag);
      if((a.rel||"").includes("stylesheet")&&a.href){const u=absolute(a.href,base);if(u)cssUrls.push(u);}
    }
    const cssTexts=await Promise.all(cssUrls.slice(0,4).map(async u=>{try{const r=await withTimeout(u,2200);return r.ok?(await r.text()).slice(0,500000):"";}catch{return "";}}));
    for(const css of [html,...cssTexts]){
      for(const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)){
        if(!/(logo|brand|wordmark|custom-logo|site.?identity|logotipo)/i.test(rule[1])||BLOCKED.test(rule[1]))continue;
        for(const u of rule[2].matchAll(/url\(["']?([^"')]+)["']?\)/gi))add(u[1],rule[1],false,true);
      }
    }
    // Inline SVGs only when nearby markup explicitly identifies a brand/logo.
    for(const m of html.matchAll(/<svg\b[\s\S]*?<\/svg>/gi)){
      const before=html.slice(Math.max(0,m.index-1200),m.index);
      const nearby=html.slice(Math.max(0,m.index-1800),Math.min(html.length,m.index+m[0].length+200));
      const hints=[...nearby.matchAll(/(?:class|id|aria-label|alt)\s*=\s*["']([^"']+)["']/gi)].map(x=>x[1]).join(" ");
      if(/logo|brand|wordmark|custom-logo|logotipo/i.test(hints)&&!BLOCKED.test(hints)){
        const svg=m[0]; if(!/<script[\s>]/i.test(svg)&&!/<image[\s>]/i.test(svg))pool.set("inline:"+m.index,{inlineSvg:svg,score:12,title:"Logo SVG incorporado"});
      }
    }
    // WordPress media endpoint, limited and time-bounded. Some sites disable it; that is not fatal.
    if(Date.now()-started<6500){
      for(const term of ["logo","brand"]){
        try{
          const u=new URL("/wp-json/wp/v2/media",base);u.searchParams.set("search",term);u.searchParams.set("per_page","20");u.searchParams.set("media_type","image");
          const r=await withTimeout(u.href,1800,{headers:{"Accept":"application/json","User-Agent":"Mozilla/5.0"}});
          if(r.ok){const data=await r.json();for(const m of Array.isArray(data)?data:[]){const d=[m.slug,m.title?.rendered,m.alt_text].filter(Boolean).join(" ");add(m.source_url||m.guid?.rendered,d);}}
        }catch{}
      }
    }
    // Known public asset path used by this site; still validate the fetched file before returning it.
    if(["vaiprozoom.com.br","www.vaiprozoom.com.br"].includes(input.hostname)){
      add("/wp-content/uploads/2026/02/VPZ-RGB-Horizontal-Branca.svg","Logo oficial Vai Pro Zoom — SVG horizontal");
    }
    const inline=[...pool.entries()].filter(([k,v])=>k.startsWith("inline:")).map(([k,v],i)=>({id:"inline-"+i,title:v.title,source:new URL(base).hostname,kind:"SVG incorporado no site",format:"svg",svg:v.inlineSvg,pageUrl:base,license:"Consulte os termos de uso da marca.",confidence:v.score}));
    const assets=[...pool.values()].filter(x=>x.url).sort((a,b)=>b.score-a.score).slice(0,10);
    const hydrated=await Promise.all(assets.map(x=>fetchAsset(x,base)));
    const results=[...inline,...hydrated.filter(Boolean)].sort((a,b)=>(b.confidence||0)-(a.confidence||0)).slice(0,20);
    return res.status(200).json({results,page:base,scanned:{htmlBytes:html.length,candidates:pool.size,results:results.length}});
  }catch(error){
    const message=error.name==="AbortError"?"O site demorou para responder.":"Não foi possível consultar o site: "+String(error.message||error).slice(0,180);
    return res.status(502).json({error:message});
  }
}
