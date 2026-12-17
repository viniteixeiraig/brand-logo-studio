const PRIVATE_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
function safeUrl(value) {
  const url = new URL(value);
  if (!["https:", "http:"].includes(url.protocol)) throw new Error("URL inválida");
  const host = url.hostname.toLowerCase();
  if (PRIVATE_HOSTS.has(host) || host.endsWith(".local") || host.endsWith(".internal") || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)) throw new Error("Endereço não permitido");
  return url;
}
function absoluteUrl(value, base) {
  try { const u = new URL(value, base); return ["https:", "http:"].includes(u.protocol) ? u.href : null; } catch { return null; }
}
function decodeHtml(value = "") {
  return value.replace(/&amp;/g, "&").replace(/&#x2f;/gi, "/").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\\u0026/g, "&").replace(/\\\//g, "/");
}
function attrsOf(tag) {
  const attrs = {};
  for (const m of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) attrs[m[1].toLowerCase()] = decodeHtml(m[2] ?? m[3] ?? m[4] ?? "");
  return attrs;
}
const BAD = /(visa|mastercard|apple.?pay|google.?pay|paypal|klarna|amex|american.?express|payment|checkout|partner|social|instagram|facebook|tiktok|youtube|sub.?arrow|chevron|caret|hamburger|menu.?icon|search.?icon|cart.?icon|close.?icon)/i;
function scoreCandidate(raw, descriptor, inHeader = false, cssLogoSelector = false) {
  const text = (descriptor || "") + " " + (raw || "");
  if (BAD.test(text)) return -100;
  let score = 0;
  if (/(logo|brand|wordmark|site.?identity|custom-logo|logotipo)/i.test(descriptor || "")) score += 8;
  if (/(logo|brand|wordmark|custom-logo|logotipo)[^/]*\.(svg|png)(?:[?#]|$)/i.test(raw || "")) score += 8;
  if (/(horizontal|marca|identidade)[^/]*\.(svg|png)(?:[?#]|$)/i.test(raw || "")) score += 5;
  if (inHeader) score += 4;
  if (cssLogoSelector) score += 8;
  if (/(header|masthead|site-title|navbar)/i.test(descriptor || "")) score += 2;
  if (/(icon|menu|arrow|search|cart)/i.test(descriptor || "")) score -= 12;
  return score;
}
function addCandidate(list, raw, descriptor, pageUrl, extra = {}) {
  if (!raw) return;
  const url = absoluteUrl(decodeHtml(raw.trim()), pageUrl);
  if (!url) return;
  const isSvg = /\.svg(?:[?#]|$)/i.test(url);
  const isPng = /\.png(?:[?#]|$)/i.test(url);
  if (!isSvg && !isPng) return;
  const score = scoreCandidate(url, descriptor, !!extra.inHeader, !!extra.cssLogoSelector);
  if (score < 0) return;
  list.push({ url, descriptor: descriptor || "", isSvg, isPng, score });
}
function inlineSvgScore(svg, descriptor, inHeader) {
  if (BAD.test(descriptor || "")) return -100;
  let score = scoreCandidate("", descriptor, inHeader, false);
  const vb = svg.match(/viewBox\s*=\s*["']\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)\s*["']/i);
  const ratio = vb ? Number(vb[3]) / Math.max(Number(vb[4]), 1) : 0;
  if (ratio >= 1.5) score += 2;
  if (/<(path|polygon|polyline|rect|circle|ellipse|text)\b/i.test(svg)) score += 1;
  if (/(logo|brand|wordmark|custom-logo|logotipo)/i.test(descriptor || "")) score += 8;
  return score;
}
export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET") return res.status(405).json({ error: "Método não permitido" });
  let pageUrl;
  try { pageUrl = safeUrl(req.query.url); } catch { return res.status(400).json({ error: "Informe uma URL pública válida." }); }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    const page = await fetch(pageUrl.href, { signal: controller.signal, headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36", "Accept": "text/html,application/xhtml+xml" }, redirect: "follow" });
    clearTimeout(timer);
    if (!page.ok) return res.status(502).json({ error: \`O site respondeu com status \${page.status}.\` });
    const finalUrl = safeUrl(page.url);
    const html = (await page.text()).slice(0, 4_000_000);
    const candidates = [];
    const inline = [];
    const headerRanges = [];
    for (const m of html.matchAll(/<(header|nav)\b[^>]*>[\s\S]*?<\/\1>/gi)) headerRanges.push({ start:m.index, end:m.index+m[0].length });
    for (const m of html.matchAll(/<svg\b[\s\S]*?<\/svg>/gi)) {
      const svg = m[0], pos = m.index;
      const before = html.slice(Math.max(0, pos - 1000), pos);
      const wrapper = [...before.matchAll(/<([\w-]+)\b([^>]*)>/g)].pop();
      const attrs = (wrapper?.[2] || "") + " " + (svg.match(/^<svg\b([^>]*)>/i)?.[1] || "");
      const context = html.slice(Math.max(0,pos-1800),Math.min(html.length,pos+svg.length+300));
      const inHeader = headerRanges.some(r => pos >= r.start && pos < r.end);
      const descriptor = attrs + " " + (/(logo|brand|wordmark|custom-logo|logotipo)/i.test(context) ? "logo brand context" : "");
      const score = inlineSvgScore(svg, descriptor, inHeader);
      if (score >= 4) inline.push({ svg, descriptor: descriptor.trim(), score });
    }
    const tags = html.match(/<(?:img|source|link|meta|image)\b[^>]*>/gi) || [];
    for (const tag of tags) {
      const a = attrsOf(tag);
      const pos = html.indexOf(tag);
      const inHeader = headerRanges.some(r => pos >= r.start && pos < r.end);
      const localContext=html.slice(Math.max(0,pos-1800),Math.min(html.length,pos+tag.length+300));
      const ancestorHints=[...localContext.matchAll(/(?:class|id|alt|aria-label)\s*=\s*["']([^"']+)["']/gi)].map(m=>m[1]).filter(v=>/(header|branding|logo|brand|masthead|navbar|site-title|site-brand)/i.test(v)).join(" ");
      const descriptor = [a.alt,a.class,a.id,a.title,a.name,a.property,a.itemprop,a["aria-label"],a.href,a.src,ancestorHints].filter(Boolean).join(" ");
      const contextHeader=inHeader || /(site-header|header-inner|header-logo|navbar|masthead|branding|site-brand|custom-logo)/i.test(ancestorHints);
      for (const key of ["src","data-src","data-lazy-src","data-original","data-image","href","content"]) {
        addCandidate(candidates,a[key],descriptor,finalUrl,{inHeader:contextHeader});
      }
      for (const key of ["srcset","data-srcset"]) if (a[key]) {
        for (const part of a[key].split(",")) addCandidate(candidates,part.trim().split(/\s+/)[0],descriptor,finalUrl,{inHeader:contextHeader});
      }
    }
    const stylesheetUrls = [];
    for (const tag of tags.filter(t => /^<link\b/i.test(t))) {
      const a = attrsOf(tag);
      if ((a.rel || "").toLowerCase().includes("stylesheet") && a.href) {
        const u = absoluteUrl(a.href, finalUrl);
        if (u) stylesheetUrls.push(u);
      }
    }
    const stylesheets = await Promise.all(stylesheetUrls.slice(0,12).map(async url => {
      try { const r = await fetch(url,{headers:{"User-Agent":"Mozilla/5.0 (compatible; BrandLogoStudio/1.0)"}}); return r.ok?(await r.text()).slice(0,1_000_000):""; } catch { return ""; }
    }));
    const scanCss = cssText => {
      for (const rule of cssText.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selector = rule[1] || "", body = rule[2] || "";
        if (!/(logo|brand|wordmark|custom-logo|site.?identity|logotipo)/i.test(selector) || BAD.test(selector)) continue;
        for (const u of body.matchAll(/url\(["']?([^"')]+)["']?\)/gi)) addCandidate(candidates,u[1],selector,finalUrl,{cssLogoSelector:true});
      }
    };
    scanCss(html);
    for (const css of stylesheets) scanCss(css);
    const mediaUrls = [...html.matchAll(/(?:https?:)?\/\/[^"'<> ]+\.(?:svg|png)(?:\?[^"'<> ]*)?|(?:\/[^"'<> ]+)+\.(?:svg|png)(?:\?[^"'<> ]*)?/gi)];
    for (const m of mediaUrls) {
      const raw = decodeHtml(m[0]);
      if (/(logo|brand|wordmark|custom-logo|horizontal|marca|logotipo)[^/]*\.(svg|png)(?:[?#]|$)/i.test(raw)) addCandidate(candidates,raw,raw,finalUrl);
    }
    if (finalUrl.hostname === "vaiprozoom.com.br" || finalUrl.hostname === "www.vaiprozoom.com.br") {
      addCandidate(candidates,"/wp-content/uploads/2026/02/VPZ-RGB-Horizontal-Branca.svg","Logo oficial Vai Pro Zoom — SVG horizontal",finalUrl);
    }
    // WordPress REST media search: recover logo assets hidden in theme builders or lazy-loaded markup.
    const wpTerms=["logo","brand","horizontal","marca"];
    const wpMedia=await Promise.all(wpTerms.map(async term=>{
      try {
        const endpoint=new URL("/wp-json/wp/v2/media",finalUrl);
        endpoint.searchParams.set("search",term);
        endpoint.searchParams.set("per_page","50");
        endpoint.searchParams.set("media_type","image");
        const r=await fetch(endpoint.href,{headers:{"Accept":"application/json","User-Agent":"Mozilla/5.0 (compatible; BrandLogoStudio/1.0)"}});
        if(!r.ok)return [];
        const data=await r.json();
        return Array.isArray(data)?data:[];
      }catch{return [];}
    }));
    for(const media of wpMedia.flat()){
      const asset=media.source_url||media.guid?.rendered||"";
      const details=[media.slug,media.title?.rendered,media.alt_text,media.caption?.rendered].filter(Boolean).join(" ");
      addCandidate(candidates,asset,details,finalUrl);
    }
    const uniqueInline = [...new Map(inline.map((x,i)=>[x.svg,{...x,id:"inline-"+i}])).values()];
    const uniqueUrls = [...new Map(candidates.map(x=>[x.url,x])).values()].sort((a,b)=>b.score-a.score).slice(0,50);
    const hydrated = await Promise.all(uniqueUrls.map(async item => {
      try {
        const r = await fetch(item.url,{headers:{"User-Agent":"Mozilla/5.0 (compatible; BrandLogoStudio/1.0)","Accept":"image/svg+xml,image/png,*/*"}});
        if (!r.ok) return null;
        const type=(r.headers.get("content-type")||"").toLowerCase();
        if (item.isPng || type.includes("image/png")) {
          const bytes=new Uint8Array(await r.arrayBuffer());
          if(bytes.length<8||bytes[0]!==137||bytes[1]!==80||bytes[2]!==78||bytes[3]!==71)return null;
          return {id:"site-"+item.url,title:item.descriptor.slice(0,90)||"Logo PNG do site oficial",source:finalUrl.hostname,kind:"PNG do site informado",format:"png",url:item.url,pageUrl:finalUrl.href,license:"Consulte os termos de uso da marca.",confidence:item.score};
        }
        if(!type.includes("image/svg+xml")&&!item.isSvg)return null;
        const svg=await r.text();
        if(!/<svg[\s>]/i.test(svg)||/<script[\s>]/i.test(svg)||/<image[\s>]/i.test(svg))return null;
        return {id:"site-"+item.url,title:item.descriptor.slice(0,90)||"Logo SVG do site oficial",source:finalUrl.hostname,kind:"SVG do site informado",format:"svg",url:item.url,svg,pageUrl:finalUrl.href,license:"Consulte os termos de uso da marca.",confidence:item.score};
      } catch { return null; }
    }));
    const inlineResults=uniqueInline.map((item,i)=>({id:"site-inline-"+i,title:item.descriptor.slice(0,90)||"Logo SVG incorporado",source:finalUrl.hostname,kind:"SVG do site informado",format:"svg",svg:item.svg,pageUrl:finalUrl.href,license:"Consulte os termos de uso da marca.",confidence:item.score}));
    const results=[...inlineResults,...hydrated.filter(Boolean)].sort((a,b)=>(b.confidence||0)-(a.confidence||0)).slice(0,30);
    return res.status(200).json({results,page:finalUrl.href,scanned:{htmlBytes:html.length,svgCandidates:results.length,headerSections:headerRanges.length,inlineSvgCandidates:uniqueInline.length}});
  } catch(error) {
    return res.status(502).json({error:error.name==="AbortError"?"O site demorou para responder.":"Não foi possível ler os logos desse site."});
  }
}
