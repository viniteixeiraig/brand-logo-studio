function safeUrl(value) {
  const url = new URL(value);
  if (!["https:", "http:"].includes(url.protocol)) throw new Error("URL inválida");
  const host = url.hostname.toLowerCase();
  if (["localhost", "127.0.0.1", "::1"].includes(host) || host.endsWith(".local") || host.endsWith(".internal") || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)) throw new Error("Endereço não permitido");
  return url;
}
export default async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).end("Método não permitido");
  let url;
  try { url = safeUrl(String(req.query?.url || "")); } catch { return res.status(400).end("URL inválida"); }
  try {
    const response = await fetch(url.href, { headers: { "User-Agent": "Mozilla/5.0 (compatible; BrandLogoStudio/1.0)", "Accept": "image/png" }, redirect: "follow" });
    if (!response.ok) return res.status(502).end("Não foi possível carregar a imagem");
    const finalUrl = safeUrl(response.url);
    const type = (response.headers.get("content-type") || "").toLowerCase();
    if (!type.includes("image/png")) return res.status(415).end("O arquivo não é PNG");
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > 12 * 1024 * 1024 || bytes.length < 8 || bytes[0] !== 137 || bytes[1] !== 80 || bytes[2] !== 78 || bytes[3] !== 71) return res.status(415).end("PNG inválido ou muito grande");
    res.setHeader("Content-Type", "image/png");
    res.setHeader("Cache-Control", "s-maxage=1800, stale-while-revalidate=3600");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return res.status(200).send(bytes);
  } catch { return res.status(502).end("Falha ao obter o PNG"); }
}
