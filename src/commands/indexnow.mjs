// Push changed URLs to IndexNow (Bing, Yandex, Naver, Seznam; DuckDuckGo via
// Bing). This is the modern replacement for the old XML-RPC / sitemap "ping":
// Google retired its sitemap-ping endpoint in 2023 and does not support
// IndexNow, so for Google the sitemap's lastmod remains the only signal.
//
// The IndexNow key is public by design — IndexNow validates it by fetching
// https://<your-host>/<key>.txt — so it lives in your web-served directory and
// is discovered from there. There is no secret to manage.

import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { loadConfig, describeConfig } from "../config.mjs";
import { fetchSitemap } from "../sitemap.mjs";
import { parseArgs, helpAndExit, fail } from "../args.mjs";

const HELP = `
openseo indexnow — submit sitemap URLs to IndexNow.

Usage:
  openseo indexnow [options]

Options:
  --since <days>     Submit URLs whose sitemap lastmod falls within this many
                     days. Default: config indexnow.sinceDays (2).
  --all              Submit every URL in the sitemap (first run, or a re-sync).
  --match <substr>   Submit only sitemap URLs whose URL contains this string,
                     e.g. --match /blog/
  --dry-run          Print the selected URLs and exit without submitting.
  --key <key>        IndexNow key, instead of discovering a key file.
  --key-dir <dir>    Directory to search for <32-hex>.txt. Default: config
                     indexnow.keyDir ("public").
  --config <path>    Config file to use. Default: ./openseo.config.json
  --print-config     Show the resolved config and exit.
  --help

--match exists because lastmod is the wrong selector for an edit that changes
many pages at once without changing the data behind them (a new byline on
every post, say): those URLs keep their old lastmod, so --since selects
nothing and --all would submit the whole site.

Getting a key:
  Generate 32 hex characters, save them to <key>.txt at your site root so that
  https://<your-host>/<key>.txt serves exactly that string, then let this
  command find it (--key-dir) or pass it with --key.

Examples:
  openseo indexnow --dry-run
  openseo indexnow --since 30
  openseo indexnow --match /blog/
  OPENSEO_INDEXNOW_KEY=abc...  openseo indexnow --all
`;

const KEY_FILE = /^[0-9a-f]{32}\.txt$/;

export async function run(argv) {
  const args = parseArgs(argv);
  if (args.has("--help") || args.has("-h")) helpAndExit(HELP);

  const config = loadConfig({ configPath: args.value("--config") });
  if (args.has("--print-config")) {
    console.log(describeConfig(config));
    return;
  }

  const host = config.host;
  const dryRun = args.has("--dry-run");
  const all = args.has("--all");
  const sinceDays = args.number("--since", config.indexnow.sinceDays);
  const match = args.value("--match");

  let key = args.value("--key", config.indexnow.key);
  let keyLocation = config.indexnow.keyLocation;

  if (!key) {
    const keyDir = resolve(args.value("--key-dir", config.indexnow.keyDir));
    let keyFile;
    try {
      keyFile = readdirSync(keyDir).find((f) => KEY_FILE.test(f));
    } catch {
      fail(
        `Could not read the key directory ${keyDir}.\n` +
          "Set indexnow.keyDir in your config, pass --key-dir, or pass --key.",
      );
    }
    if (!keyFile) {
      fail(
        `No IndexNow key file in ${keyDir} (expected <32 hex chars>.txt).\n` +
          "Generate 32 hex characters, serve them at https://" +
          host +
          "/<key>.txt, then re-run — or pass --key.",
      );
    }
    key = readFileSync(join(keyDir, keyFile), "utf8").trim();
    keyLocation ??= `https://${host}/${keyFile}`;
  }
  keyLocation ??= `https://${host}/${key}.txt`;

  const entries = await fetchSitemap(config.sitemapUrl);
  const cutoff = Date.now() - sinceDays * 86_400_000;
  const urls = entries
    .filter((e) =>
      match ? e.loc.includes(match) : all || (e.lastmod && e.lastmod.getTime() >= cutoff),
    )
    .map((e) => e.loc)
    .filter((u) => {
      try {
        return new URL(u).host === host;
      } catch {
        return false;
      }
    });

  const selector = match ? `matching ${match}` : all ? "all" : `lastmod within ${sinceDays}d`;
  console.log(
    `sitemap: ${entries.length} URLs · selected: ${urls.length} (${selector})`,
  );
  if (urls.length === 0) return;
  if (dryRun) {
    urls.forEach((u) => console.log("  ", u));
    return;
  }

  const res = await fetch(config.indexnow.endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ host, key, keyLocation, urlList: urls }),
  });
  // 200 = received. 202 = received, key still to be validated. Anything else
  // is a problem — most often a key that isn't reachable at keyLocation.
  console.log(
    `IndexNow -> HTTP ${res.status}${res.ok ? " (accepted)" : ` ${await res.text()}`}`,
  );
  if (!res.ok) process.exitCode = 1;
}
