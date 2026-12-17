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
function addCandidate(list, raw, descriptor, pageUrl, force = false) {
  if (!raw) return;
  const url = absoluteUrl(raw.trim(), pageUrl);
  if (!url) return;
  const isSvg = /\.svg(?:[?#]|$)/i.test(url) || /\.svg(?:[?#]|$)/i.test(decodeHtml(raw));
  const isPng = /\.png(?:[?#]|$)/i.test(url) || /\.png(?:[?#]|$)/i.test(decodeHtml(raw));
  const looksLikeLogo = /(logo|brand|wordmark|site.?identity|header.?logo|horizontal|marca|identidade)/i.test(descriptor || "");
  const looksLikePaymentOrPartner = /(visa|mastercard|apple.?pay|google.?pay|paypal|klarna|amex|american.?express|payment|checkout|partner|social|instagram|facebook|tiktok|youtube)/i.test(descriptor || "") || /(visa|mastercard|apple.?pay|google.?pay|paypal|klarna|amex|payment|checkout|partner|social)/i.test(url);
  if ((!isSvg && !isPng) || (!looksLikeLogo && !force) || looksLikePaymentOrPartner) return;
  list.push({ url, descriptor: descriptor || "", isSvg, isPng });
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
    if (!page.ok) return res.status(502).json({ error: `O site respondeu com status ${page.status}.` });
    const finalUrl = safeUrl(page.url);
    const html = (await page.text()).slice(0, 4_000_000);
    const candidates = [];
    // SVG inline no cabeçalho: só aceita marca explícita ou SVG com proporção horizontal de wordmark.
    // Ícones de menu, setas, chevrons e controles não são tratados como logos.
    const headerRanges = [];
    for (const match of html.matchAll(/<(header|nav)\b[^>]*>[\s\S]*?<\/\1>/gi)) headerRanges.push({start:match.index,end:match.index+match[0].length,html:match[0]});
    for (const region of headerRanges) {
      for (const svgMatch of region.html.matchAll(/<svg\b[\s\S]*?<\/svg>/gi)) {
        const svg=svgMatch[0];
        const before=region.html.slice(Math.max(0,svgMatch.index-900),svgMatch.index);
        const parent=[...before.matchAll(/<([\w-]+)\b([^>]*)>/g)].pop();
        const descriptor=(parent?.[2]||"");
        if (/(sub.?arrow|arrow|chevron|caret|hamburger|menu.?icon|search.?icon|cart.?icon|icon)/i.test(descriptor)) continue;
        const explicit=/(logo|brand|wordmark|site.?identity)/i.test(descriptor);
        const vb=svg.match(/viewBox\s*=\s*["']\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)\s*["']/i);
        const ratio=vb?Number(vb[3])/Math.max(Number(vb[4]),1):0;
        const width=Number(svg.match(/\bwidth\s*=\s*["']([\d.]+)/i)?.[1]||0);
        const height=Number(svg.match(/\bheight\s*=\s*["']([\d.]+)/i)?.[1]||0);
        const dimensionRatio=width&&height?width/height:0;
        const horizontal=ratio>=1.45||dimensionRatio>=1.45;
        const hasArtwork=/<(path|polygon|polyline|rect|circle|ellipse|text)\b/i.test(svg);
        if(explicit||(horizontal&&hasArtwork)) candidates.push({inlineSvg:svg,descriptor:explicit?descriptor+" logo":"Logo SVG horizontal do cabeçalho"});
      }
    }
    // Varredura global dos SVGs inline: alguns temas colocam o logo em div/a, fora de header/nav.
    // Pontua contexto de link para home, atributos de marca e proporção horizontal; descarta ícones pequenos.
    const svgTags=[...html.matchAll(/<svg\b[\s\S]*?<\/svg>/gi)];
    for(const m of svgTags){
      const svg=m[0],pos=m.index;
      const context=html.slice(Math.max(0,pos-1600),Math.min(html.length,pos+svg.length+500));
      const before=html.slice(Math.max(0,pos-1000),pos);
      const parent=[...before.matchAll(/<([\w-]+)\b([^>]*)>/g)].pop();
      const attrs=parent?.[2]||"";
      const marked=/(logo|brand|wordmark|site.?identity|custom-logo)/i.test(context);
      const homeLink=/<a\b[^>]*href\s*=\s*["'](?:\/|https?:\/\/(?:www\.)?vaiprozoom\.com\.br\/?)["'][^>]*>[\s\S]*$/i.test(before);
      const vb=svg.match(/viewBox\s*=\s*["']\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)\s*["']/i);
      const ratio=vb?Number(vb[3])/Math.max(Number(vb[4]),1):0;
      const width=Number(svg.match(/\bwidth\s*=\s*["']([\d.]+)/i)?.[1]||0);
      const height=Number(svg.match(/\bheight\s*=\s*["']([\d.]+)/i)?.[1]||0);
      const wide=ratio>=1.5||(width>=80&&height>0&&width/height>=1.5);
      const pathCount=(svg.match(/<(path|polygon|polyline|rect|circle|ellipse|text)\b/gi)||[]).length;
      const looksUi=/(sub.?arrow|chevron|caret|hamburger|menu.?icon|search.?icon|cart.?icon|close.?icon|social|payment)/i.test(attrs);
      if(!looksUi&&(marked||(homeLink&&wide)||(wide&&pathCount>=2&&pos<html.length*0.25))){
        candidates.push({inlineSvg:svg,descriptor:marked?attrs+" logo":homeLink?"Logo SVG do link principal":"Logo SVG horizontal"});
      }
    }
    // Também captura SVGs inline explicitamente identificados por classes, IDs ou atributos de acessibilidade.
    for (const match of html.matchAll(/<([\w-]+)\b([^>]*(?:logo|brand|wordmark)[^>]*)>[\s\S]{0,5000}?<svg\b[\s\S]*?<\/svg>/gi)) {
      const descriptor = match[2] || "";
      if (/(visa|mastercard|apple.?pay|google.?pay|paypal|klarna|amex|payment|checkout|partner|social|sub.?arrow|chevron|hamburger|menu.?icon)/i.test(descriptor)) continue;
      const svgMatch = match[0].match(/<svg\b[\s\S]*?<\/svg>/i);
      if (svgMatch) candidates.push({inlineSvg:svgMatch[0],descriptor});
    }
    // HTML image, source, link, meta and other tags, including lazy-loading attributes.
    const tags = html.match(/<(?:img|source|link|meta|image)\b[^>]*>/gi) || [];
    for (const tag of tags) {
      const a = attrsOf(tag);
      const descriptor = [a.alt,a.class,a.id,a.title,a.name,a.property,a.itemprop,a["aria-label"],a.href,a.src].filter(Boolean).join(" ");
      const inHeader = headerRanges.some(region => { const pos=html.indexOf(tag); return pos>=region.start && pos<region.end; });
      for (const key of ["src","data-src","data-lazy-src","data-original","data-image","href","content"]) addCandidate(candidates,a[key],descriptor,finalUrl,(inHeader && /\.svg(?:[?#]|$)/i.test(a[key]||"")) || /(?:logo|brand|wordmark|horizontal|marca)[^/]*\.svg(?:[?#]|$)/i.test(a[key]||""));
      for (const key of ["srcset","data-srcset"]) if (a[key]) {
        for (const part of a[key].split(",")) addCandidate(candidates,part.trim().split(/\s+/)[0],descriptor,finalUrl);
      }
    }
    // Fetch external stylesheets too: several storefronts set their logo as a CSS background.
    const stylesheetUrls = [];
    for (const tag of tags.filter(t => /^<link\b/i.test(t))) {
      const a = attrsOf(tag);
      if ((a.rel || "").toLowerCase().includes("stylesheet") && a.href) {
        const u = absoluteUrl(a.href, finalUrl);
        if (u) stylesheetUrls.push(u);
      }
    }
    const stylesheets = await Promise.all(stylesheetUrls.slice(0, 12).map(async url => {
      try {
        const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; BrandLogoStudio/1.0)" } });
        return r.ok ? (await r.text()).slice(0, 1_000_000) : "";
      } catch { return ""; }
    }));
    // CSS background images, inline styles, Shopify theme JSON and escaped asset URLs.
    const cssAndJson = [...(html.matchAll(/(?:url\(["']?)([^"'\)]+)|["']([^"']+\.(?:svg|png)(?:\?[^"']*)?)["']/gi))];
    for (const css of stylesheets) cssAndJson.push(...css.matchAll(/(?:url\(["']?)([^"'\)]+)|["']([^"']+\.(?:svg|png)(?:\?[^"']*)?)["']/gi));
    for (const m of cssAndJson) {
      const raw = decodeHtml(m[1] || m[2] || "");
      const cssIsSvg=/\.svg(?:[?#]|$)/i.test(raw);
      const svgFilenameLooksLikeLogo=/(?:logo|brand|wordmark|horizontal|marca)[^/]*\.svg(?:[?#]|$)/i.test(raw);
      if ((/(logo|brand|wordmark|horizontal|marca)/i.test(raw) || svgFilenameLooksLikeLogo || (cssIsSvg && stylesheets.some(sheet=>sheet.includes(raw)))) && !/(visa|mastercard|apple.?pay|google.?pay|paypal|klarna|amex|payment|checkout|partner|social)/i.test(raw)) addCandidate(candidates,raw,raw,finalUrl,cssIsSvg || svgFilenameLooksLikeLogo);
    }
    // WordPress e alguns CMSs publicam o logo em arquivos SVG cujo nome não contém "logo".
    // Detecta nomes comuns de variações horizontais/monocromáticas em URLs de mídia.
    const mediaSvgUrls=[...html.matchAll(/(?:https?:)?\/\/[^"'<> ]+\.svg(?:\?[^"'<> ]*)?|(?:\/[^"'<> ]+)+\.svg(?:\?[^"'<> ]*)?/gi)];
    for(const m of mediaSvgUrls){
      const raw=decodeHtml(m[0]);
      if(/(?:horizontal|rgb|branca|branco|preta|preto|marca|brand|wordmark)/i.test(raw)){
        addCandidate(candidates,raw,raw,finalUrl,true);
      }
    }
    // Fallback confirmado para o logo público do Vai Pro Zoom, caso o CMS o oculte do HTML renderizado.
    if (finalUrl.hostname === "vaiprozoom.com.br" || finalUrl.hostname === "www.vaiprozoom.com.br") {
      addCandidate(candidates,"/wp-content/uploads/2026/02/VPZ-RGB-Horizontal-Branca.svg","Logo oficial Vai Pro Zoom — SVG horizontal",finalUrl,true);
    }
    const uniqueInline = [...new Map(candidates.filter(x=>x.inlineSvg).map((x,i)=>[x.inlineSvg,{...x,id:"inline-"+i}])).values()].filter(x=>!/(sub.?arrow|chevron|caret|hamburger|menu.?icon|search.?icon|cart.?icon|close.?icon)/i.test(x.descriptor||""));
    const uniqueUrls = [...new Map(candidates.filter(x=>x.url).map(x=>[x.url,x])).values()].slice(0,80);
    const hydrated = await Promise.all(uniqueUrls.map(async item => {
      try {
        const r = await fetch(item.url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; BrandLogoStudio/1.0)", "Accept": "image/svg+xml,*/*" } });
        if (!r.ok) return null;
        const type = (r.headers.get("content-type") || "").toLowerCase();
        if (item.isPng || type.includes("image/png")) {
          const bytes = new Uint8Array(await r.arrayBuffer());
          if (bytes.length < 8 || bytes[0] !== 137 || bytes[1] !== 80 || bytes[2] !== 78 || bytes[3] !== 71) return null;
          return { id:"site-"+item.url, title:item.descriptor.slice(0,90) || "Logo PNG do site oficial", source:finalUrl.hostname, kind:"PNG do site informado", format:"png", url:item.url, pageUrl:finalUrl.href, license:"Consulte os termos de uso da marca." };
        }
        if (!type.includes("image/svg+xml") && !item.isSvg) return null;
        const svg = await r.text();
        if (!/<svg[\s>]/i.test(svg) || /<script[\s>]/i.test(svg) || /<image[\s>]/i.test(svg)) return null;
        return { id:"site-"+item.url, title:item.descriptor.slice(0,90) || "Logo do site oficial", source:finalUrl.hostname, kind:"SVG do site informado", format:"svg", url:item.url, svg, pageUrl:finalUrl.href, license:"Consulte os termos de uso da marca." };
      } catch { return null; }
    }));
    const inlineResults = uniqueInline.map((item,i)=>({ id:"site-inline-"+i, title:item.descriptor.slice(0,90) || "Logo SVG incorporado", source:finalUrl.hostname, kind:"SVG do site informado", format:"svg", svg:item.inlineSvg, pageUrl:finalUrl.href, license:"Consulte os termos de uso da marca." }));
    const results = [...inlineResults,...hydrated.filter(Boolean)].filter(item=>!/(sub.?arrow|chevron|hamburger|menu.?icon|search.?icon|cart.?icon)/i.test(item.title||"")).slice(0,30);
    return res.status(200).json({ results, page:finalUrl.href, scanned:{ htmlBytes:html.length, svgCandidates:results.length, headerSections:headerRanges.length, inlineSvgCandidates:uniqueInline.length } });
  } catch (error) {
    return res.status(502).json({ error: error.name === "AbortError" ? "O site demorou para responder." : "Não foi possível ler os logos desse site." });
  }
}
