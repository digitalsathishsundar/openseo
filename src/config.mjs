// Config loading for OpenSEO.
//
// Precedence, highest first:
//   1. CLI flags            (handled by each command)
//   2. Environment variables (OPENSEO_*)
//   3. Config file          (./openseo.config.json, or $OPENSEO_CONFIG)
//   4. Built-in defaults    (DEFAULTS below)
//
// Nothing here is specific to any one site: every host, sitemap URL, project
// id and path comes from one of the four layers above.

import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

export const DEFAULTS = {
  // Canonical origin of the site, with trailing slash. Everything else can be
  // derived from this.
  siteUrl: "https://www.example.com/",

  // Bare hostname. Derived from siteUrl when left null.
  host: null,

  // Derived from siteUrl when left null.
  sitemapUrl: null,

  searchConsole: {
    // The property exactly as Search Console spells it. URL-prefix properties
    // look like "https://www.example.com/" (trailing slash required); Domain
    // properties look like "sc-domain:example.com".
    // Derived from siteUrl when left null.
    siteUrl: null,
    // Google Cloud project billed for the quota. Required for the user
    // credential (gcloud ADC) path; may be left null with a service account.
    quotaProjectId: null,
    // URLs to run through the URL Inspection API without --all.
    sampleSize: 12,
    // Search-performance window, in days.
    performanceDays: 28,
    // Rows of query data to pull.
    performanceRowLimit: 20,
    // Pause between URL Inspection calls. The documented quota is 600/min.
    requestDelayMs: 150,
  },

  indexnow: {
    endpoint: "https://api.indexnow.org/indexnow",
    // Directory searched for a <32-hex>.txt IndexNow key file. The key is
    // public by design (IndexNow validates it by fetching it over HTTP), so
    // this is a web-served directory, not a secret store.
    keyDir: "public",
    // Set either of these to skip key-file discovery entirely.
    key: null,
    keyLocation: null,
    // Default lastmod window, in days.
    sinceDays: 2,
  },

  rendering: {
    // What to audit. A local dev/preview server by default, since this check
    // is most useful before a deploy.
    baseUrl: "http://localhost:3000",
    // URLs sampled per route group without --all.
    sampleSize: 3,
    // Shortest meta description accepted as present.
    minMetaDescriptionLength: 50,
    // Pages that SHOULD be noindex, asserted in the opposite direction.
    // e.g. [{ "path": "/search?q=example", "expectStatus": 200 }]
    noindexChecks: [],
  },

  onPage: {
    // Where to fetch pages from. Falls back to siteUrl when null.
    baseUrl: null,
    // Only grade sitemap URLs whose path contains one of these. Empty = all.
    include: [],
    // Yoast-style thresholds. Raise or lower them to match your own editorial
    // standard; nothing here is enforced beyond the exit code.
    thresholds: {
      wordCountPass: 1500,
      wordCountWarn: 800,
      metaDescriptionMin: 120,
      metaDescriptionMax: 160,
      titleMax: 65,
      minSubheadings: 4,
      maxParagraphWords: 150,
      minInternalLinks: 3,
      minImagesWithAlt: 1,
    },
  },
};

// Environment variable -> dotted config path.
export const ENV_MAP = {
  OPENSEO_SITE_URL: "siteUrl",
  OPENSEO_HOST: "host",
  OPENSEO_SITEMAP_URL: "sitemapUrl",

  OPENSEO_SC_SITE_URL: "searchConsole.siteUrl",
  OPENSEO_SC_QUOTA_PROJECT: "searchConsole.quotaProjectId",
  OPENSEO_SC_SAMPLE_SIZE: "searchConsole.sampleSize",
  OPENSEO_SC_PERFORMANCE_DAYS: "searchConsole.performanceDays",

  OPENSEO_INDEXNOW_ENDPOINT: "indexnow.endpoint",
  OPENSEO_INDEXNOW_KEY: "indexnow.key",
  OPENSEO_INDEXNOW_KEY_DIR: "indexnow.keyDir",
  OPENSEO_INDEXNOW_KEY_LOCATION: "indexnow.keyLocation",
  OPENSEO_INDEXNOW_SINCE_DAYS: "indexnow.sinceDays",

  OPENSEO_BASE_URL: "rendering.baseUrl",
  OPENSEO_RENDERING_SAMPLE_SIZE: "rendering.sampleSize",

  OPENSEO_ONPAGE_BASE_URL: "onPage.baseUrl",
};

const isPlainObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);

function deepMerge(base, override) {
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [k, v] of Object.entries(override ?? {})) {
    if (v === undefined) continue;
    out[k] = isPlainObject(v) && isPlainObject(base?.[k]) ? deepMerge(base[k], v) : v;
  }
  return out;
}

function setPath(obj, dotted, value) {
  const parts = dotted.split(".");
  let node = obj;
  for (const part of parts.slice(0, -1)) {
    node[part] ??= {};
    node = node[part];
  }
  const leaf = parts.at(-1);
  // Numbers in the defaults stay numbers when they arrive as env strings.
  const previous = node[leaf];
  node[leaf] =
    typeof previous === "number" && value !== "" && Number.isFinite(Number(value))
      ? Number(value)
      : value;
}

function withTrailingSlash(url) {
  return url.endsWith("/") ? url : `${url}/`;
}

/**
 * Load config from file + env on top of the defaults, then fill in everything
 * that can be derived from siteUrl.
 *
 * @param {{ configPath?: string }} [opts]
 */
export function loadConfig(opts = {}) {
  const explicit = opts.configPath ?? process.env.OPENSEO_CONFIG ?? null;
  const candidates = explicit
    ? [resolve(explicit)]
    : [resolve(process.cwd(), "openseo.config.json")];

  let fileConfig = {};
  let configFile = null;
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    try {
      fileConfig = JSON.parse(readFileSync(candidate, "utf8"));
    } catch (err) {
      throw new Error(`Could not parse ${candidate}: ${err.message}`);
    }
    configFile = candidate;
    break;
  }
  if (explicit && !configFile) throw new Error(`Config file not found: ${candidates[0]}`);

  // structuredClone so the derivations below can never write back into the
  // exported DEFAULTS object: loadConfig must be callable more than once in
  // one process and give the same answer every time.
  const config = deepMerge(structuredClone(DEFAULTS), fileConfig);

  for (const [envKey, dotted] of Object.entries(ENV_MAP)) {
    const raw = process.env[envKey];
    if (raw !== undefined && raw !== "") setPath(config, dotted, raw);
  }

  // Derivations. Each only applies when the value was not supplied.
  config.siteUrl = withTrailingSlash(config.siteUrl);
  const origin = new URL(config.siteUrl);
  config.host ??= origin.host;
  config.sitemapUrl ??= new URL("sitemap.xml", config.siteUrl).toString();
  config.searchConsole.siteUrl ??= config.siteUrl;
  config.onPage.baseUrl ??= config.siteUrl;
  config.configFile = configFile;

  return config;
}

/** Print the resolved config, for debugging a precedence surprise. */
export function describeConfig(config) {
  const { configFile, ...rest } = config;
  return `${configFile ? `config file: ${configFile}` : "config file: none (using defaults)"}\n${JSON.stringify(rest, null, 2)}`;
}
