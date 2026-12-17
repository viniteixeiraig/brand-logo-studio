const PRIVATE_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
function safeUrl(value) {
  const url = new URL(value);
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("URL inválida");
  const host = url.hostname.toLowerCase();
  if (PRIVATE_HOSTS.has(host) || host.endsWith(".local") || host.endsWith(".internal") || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)) throw new Error("Endereço não permitido");
  return url;
}
function absoluteUrl(value, base) {
  try { const u = new URL(value, base); return u.protocol === "https:" ? u.href : null; } catch { return null; }
}
function decodeHtml(value = "") {
  return value.replace(/&amp;/g, "&").replace(/&#x2f;/gi, "/").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}
export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET") return res.status(405).json({ error: "Método não permitido" });
  let pageUrl;
  try { pageUrl = safeUrl(req.query.url); } catch { return res.status(400).json({ error: "Informe uma URL HTTPS válida de um site público." }); }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    const page = await fetch(pageUrl.href, { signal: controller.signal, headers: { "User-Agent": "Mozilla/5.0 (compatible; BrandLogoStudio/1.0)", "Accept": "text/html" }, redirect: "follow" });
    clearTimeout(timer);
    if (!page.ok) return res.status(502).json({ error: `O site respondeu com status ${page.status}.` });
    const finalUrl = safeUrl(page.url);
    const html = (await page.text()).slice(0, 2_000_000);
    const candidates = [];
    const inline = html.match(/<svg\b[\s\S]*?<\/svg>/gi) || [];
    inline.forEach((svg, i) => candidates.push({ id: `site-inline-${i}`, title: `Logo SVG incorporado ${i + 1}`, source: finalUrl.hostname, kind: "SVG do site oficial", svg, pageUrl: finalUrl.href, license: "Consulte os termos de uso da marca." }));
    const tags = html.match(/<(?:img|source|link)\b[^>]*>/gi) || [];
    for (const tag of tags) {
      const attrs = {};
      for (const m of tag.matchAll(/([\w:-]+)\s*=\s*["']([^"']*)["']/g)) attrs[m[1].toLowerCase()] = decodeHtml(m[2]);
      const descriptor = [attrs.alt, attrs.class, attrs.id, attrs.title, attrs.src, attrs.href].join(" ").toLowerCase();
      const raw = attrs.src || attrs.href;
      if (!raw || !/\.svg(?:[?#]|$)/i.test(raw) && !/(logo|brand|symbol)/i.test(descriptor)) continue;
      const assetUrl = absoluteUrl(raw, finalUrl);
      if (!assetUrl || !/\.svg(?:[?#]|$)/i.test(assetUrl)) continue;
      candidates.push({ id: `site-${assetUrl}`, title: attrs.alt || attrs.title || "Logo do site oficial", source: finalUrl.hostname, kind: "SVG do site oficial", url: assetUrl, pageUrl: finalUrl.href, license: "Consulte os termos de uso da marca." });
    }
    const unique = [...new Map(candidates.map(x => [x.id, x])).values()].slice(0, 20);
    const hydrated = await Promise.all(unique.map(async item => {
      if (item.svg) return item;
      try {
        const r = await fetch(item.url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; BrandLogoStudio/1.0)" } });
        if (!r.ok) return null;
        const svg = await r.text();
        if (!/<svg[\s>]/i.test(svg) || /<script[\s>]/i.test(svg) || /<image[\s>]/i.test(svg)) return null;
        return { ...item, svg };
      } catch { return null; }
    }));
    return res.status(200).json({ results: hydrated.filter(Boolean), page: finalUrl.href });
  } catch (error) {
    return res.status(502).json({ error: error.name === "AbortError" ? "O site demorou para responder." : "Não foi possível ler os logos desse site." });
  }
}
