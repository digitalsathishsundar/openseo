// Live index status straight from Google Search Console: sitemap health, index
// coverage per URL, canonical disagreements, and top search queries.
//
// This answers the question an on-page rubric can't. `openseo on-page` grades
// the content you wrote; this reports what Google has actually done with it.

import { loadConfig, describeConfig } from "../config.mjs";
import { fetchSitemapUrls, sample } from "../sitemap.mjs";
import { parseArgs, helpAndExit, fail } from "../args.mjs";

const HELP = `
openseo search-console — index coverage, sitemap health and query performance
from the Google Search Console API.

Usage:
  openseo search-console [options]

Options:
  --all                 Inspect every sitemap URL instead of a sample (slow;
                        one API call per URL).
  --sample <n>          Number of URLs to inspect. Default: config
                        searchConsole.sampleSize (12).
  --days <n>            Search-performance window. Default: config
                        searchConsole.performanceDays (28).
  --site <property>     Override the Search Console property for this run,
                        e.g. https://www.example.com/ or sc-domain:example.com
  --json                Machine-readable output.
  --config <path>       Config file to use. Default: ./openseo.config.json
  --print-config        Show the resolved config and exit.
  --help

Credentials:
  Uses Google Application Default Credentials. The Search Console APIs need
  scopes a plain \`gcloud auth application-default login\` does not grant, so
  re-auth with the scopes listed in the README, or point
  GOOGLE_APPLICATION_CREDENTIALS at a service-account key JSON file whose
  service account has been added as a user on the Search Console property.

  The user-credential path also needs a quota project. Set it with
  searchConsole.quotaProjectId in your config, or OPENSEO_SC_QUOTA_PROJECT.

Examples:
  openseo search-console
  openseo search-console --all --json > seo.json
  OPENSEO_SITE_URL=https://example.com/ openseo search-console --days 90
`;

export async function run(argv) {
  const args = parseArgs(argv);
  if (args.has("--help") || args.has("-h")) helpAndExit(HELP);

  const config = loadConfig({ configPath: args.value("--config") });
  if (args.has("--print-config")) {
    console.log(describeConfig(config));
    return;
  }

  const property = args.value("--site", config.searchConsole.siteUrl);
  const quotaProject = config.searchConsole.quotaProjectId;
  const inspectAll = args.has("--all");
  const sampleSize = inspectAll
    ? Infinity
    : args.number("--sample", config.searchConsole.sampleSize);
  const days = args.number("--days", config.searchConsole.performanceDays);
  const asJson = args.has("--json");

  let GoogleAuth;
  try {
    ({ GoogleAuth } = await import("google-auth-library"));
  } catch {
    fail(
      "google-auth-library is not installed.\n" +
        "  npm install google-auth-library\n" +
        "Only this command needs it; the others have no dependencies.",
    );
  }

  const auth = new GoogleAuth({
    scopes: [
      "https://www.googleapis.com/auth/webmasters.readonly",
      "https://www.googleapis.com/auth/cloud-platform",
    ],
  });

  async function api(url, { method = "GET", body } = {}) {
    const client = await auth.getClient();
    const headers = quotaProject ? { "x-goog-user-project": quotaProject } : {};
    const res = await client.request({ url, method, headers, data: body });
    return res.data;
  }

  const encProperty = encodeURIComponent(property);

  async function sitemapStatus() {
    const data = await api(
      `https://www.googleapis.com/webmasters/v3/sites/${encProperty}/sitemaps`,
    );
    return (data.sitemap ?? []).map((s) => ({
      path: s.path,
      lastSubmitted: s.lastSubmitted ?? null,
      lastDownloaded: s.lastDownloaded ?? null,
      errors: Number(s.errors ?? 0),
      warnings: Number(s.warnings ?? 0),
      submitted: Number(s.contents?.[0]?.submitted ?? 0),
    }));
  }

  async function inspect(url) {
    const data = await api(
      "https://searchconsole.googleapis.com/v1/urlInspection/index:inspect",
      {
        method: "POST",
        body: { inspectionUrl: url, siteUrl: property, languageCode: "en-US" },
      },
    );
    const r = data.inspectionResult?.indexStatusResult ?? {};
    return {
      url,
      verdict: r.verdict ?? null,
      coverage: r.coverageState ?? null,
      lastCrawl: r.lastCrawlTime ?? null,
      userCanonical: r.userCanonical ?? null,
      googleCanonical: r.googleCanonical ?? null,
    };
  }

  async function performance() {
    const end = new Date();
    const start = new Date(end.getTime() - days * 86_400_000);
    const iso = (d) => d.toISOString().slice(0, 10);
    const data = await api(
      `https://www.googleapis.com/webmasters/v3/sites/${encProperty}/searchAnalytics/query`,
      {
        method: "POST",
        body: {
          startDate: iso(start),
          endDate: iso(end),
          dimensions: ["query"],
          rowLimit: config.searchConsole.performanceRowLimit,
        },
      },
    );
    return (data.rows ?? []).map((row) => ({
      query: row.keys[0],
      clicks: row.clicks,
      impressions: row.impressions,
      position: Number(row.position.toFixed(1)),
    }));
  }

  const urls = await fetchSitemapUrls(config.sitemapUrl);
  const targets = sample(urls, sampleSize);

  const results = [];
  for (const url of targets) {
    try {
      results.push(await inspect(url));
    } catch (err) {
      results.push({ url, error: err.message?.slice(0, 160) ?? "failed" });
    }
    await new Promise((r) => setTimeout(r, config.searchConsole.requestDelayMs));
  }

  const [sitemaps, queries] = await Promise.all([sitemapStatus(), performance()]);

  const coverage = {};
  for (const r of results) {
    const key = r.error ? `error: ${r.error}` : (r.coverage ?? "unknown");
    coverage[key] = (coverage[key] ?? 0) + 1;
  }
  // Yours vs Google's pick: a mismatch means Google is overriding your
  // canonical tag, usually because it found a better duplicate.
  const mismatches = results.filter(
    (r) =>
      r.userCanonical && r.googleCanonical && r.userCanonical !== r.googleCanonical,
  );

  if (asJson) {
    console.log(
      JSON.stringify(
        { property, sitemaps, coverage, mismatches, results, queries },
        null,
        2,
      ),
    );
    return;
  }

  console.log(`\nSearch Console report — ${property}`);
  console.log(
    `sitemap URLs: ${urls.length}   inspected: ${targets.length}${inspectAll ? "" : "  (--all for every URL)"}`,
  );

  console.log("\nSitemaps");
  if (!sitemaps.length) console.log("  none submitted to this property yet");
  for (const s of sitemaps) {
    console.log(`  ${s.path}`);
    console.log(
      `    submitted ${s.submitted} URLs · errors ${s.errors} · warnings ${s.warnings}`,
    );
    console.log(`    last read by Google: ${s.lastDownloaded ?? "not yet"}`);
  }

  console.log("\nIndex coverage");
  for (const [state, count] of Object.entries(coverage).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${String(count).padStart(3)}  ${state}`);
  }

  const indexed = results.filter((r) => r.verdict === "PASS");
  if (indexed.length) {
    console.log("\nIndexed");
    for (const r of indexed) console.log(`  ${r.url}  (crawled ${r.lastCrawl ?? "?"})`);
  }

  if (mismatches.length) {
    console.log("\nCanonical mismatches — Google disagrees with your canonical tag");
    for (const r of mismatches) {
      console.log(`  ${r.url}\n    yours:  ${r.userCanonical}\n    google: ${r.googleCanonical}`);
    }
  }

  console.log(`\nTop queries (${days}d)`);
  if (!queries.length) console.log("  no impressions recorded yet");
  for (const q of queries) {
    console.log(
      `  ${q.query.padEnd(45)} clicks ${q.clicks}  impr ${q.impressions}  pos ${q.position}`,
    );
  }
  console.log();
}

export function onError(err) {
  console.error("search-console failed:", err.message);
  if (String(err.message).includes("scope")) {
    console.error("Re-auth with the scoped gcloud command in the README.");
  }
  if (String(err.message).includes("quota project")) {
    console.error("Set searchConsole.quotaProjectId (or OPENSEO_SC_QUOTA_PROJECT).");
  }
}
