// Sitemap reading. One regex pass, no XML parser dependency — sitemaps are a
// fixed, flat schema and the only two fields any of these commands needs are
// <loc> and <lastmod>.

/**
 * Fetch a sitemap and return its entries. Follows <sitemapindex> one level
 * deep, which covers every generator that splits by section or by 50k URLs.
 *
 * @param {string} url
 * @returns {Promise<Array<{ loc: string, lastmod: Date | null }>>}
 */
export async function fetchSitemap(url, { depth = 0 } = {}) {
  const res = await fetch(url, { headers: { "user-agent": "openseo" } });
  if (!res.ok) throw new Error(`${url} returned HTTP ${res.status}`);
  const xml = await res.text();

  if (/<sitemapindex/i.test(xml) && depth < 2) {
    const children = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
    const nested = await Promise.all(
      children.map((child) =>
        fetchSitemap(child, { depth: depth + 1 }).catch(() => []),
      ),
    );
    return nested.flat();
  }

  return [...xml.matchAll(/<url>[\s\S]*?<\/url>/g)].map((block) => {
    const loc = block[0].match(/<loc>([^<]+)<\/loc>/)?.[1]?.trim() ?? "";
    const lastmodRaw = block[0].match(/<lastmod>([^<]+)<\/lastmod>/)?.[1]?.trim() ?? null;
    const lastmod = lastmodRaw ? new Date(lastmodRaw) : null;
    return { loc, lastmod: lastmod && !Number.isNaN(+lastmod) ? lastmod : null };
  }).filter((e) => e.loc);
}

/** Just the URLs, for callers that don't care about lastmod. */
export async function fetchSitemapUrls(url) {
  return (await fetchSitemap(url)).map((e) => e.loc);
}

/**
 * Evenly spaced sample rather than the first N, so a systemic problem past
 * the Nth generated page isn't missed just because sitemap order is stable.
 */
export function sample(items, n) {
  if (!Number.isFinite(n) || items.length <= n) return items;
  const step = items.length / n;
  return Array.from({ length: n }, (_, i) => items[Math.floor(i * step)]);
}
