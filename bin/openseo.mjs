#!/usr/bin/env node
// OpenSEO — four standalone SEO checks for any website.

const COMMANDS = {
  "search-console": "../src/commands/search-console.mjs",
  indexnow: "../src/commands/indexnow.mjs",
  "on-page": "../src/commands/on-page.mjs",
  rendering: "../src/commands/rendering.mjs",
};

const ALIASES = {
  sc: "search-console",
  gsc: "search-console",
  ping: "indexnow",
  content: "on-page",
  render: "rendering",
};

const HELP = `
openseo — SEO checks you can run from a terminal or a CI job.

Usage:
  openseo <command> [options]

Commands:
  on-page           Grade pages against a Yoast-style on-page rubric.
  rendering         Assert title/description/canonical/H1/robots are in the
                    raw HTML, before any JavaScript runs.
  search-console    Index coverage, sitemap health and top queries from the
                    Google Search Console API.
  indexnow          Submit changed URLs to IndexNow (Bing, Yandex, Naver,
                    Seznam, and DuckDuckGo via Bing).

Run \`openseo <command> --help\` for that command's options.

Configuration:
  Reads ./openseo.config.json (or $OPENSEO_CONFIG). Copy
  openseo.config.example.json, set siteUrl, and every command has what it
  needs. Precedence is CLI flags > OPENSEO_* env vars > config file >
  built-in defaults. Any command prints what it resolved with --print-config.
`;

const [name, ...rest] = process.argv.slice(2);

if (!name || name === "--help" || name === "-h" || name === "help") {
  console.log(HELP.trim());
  process.exit(0);
}

if (name === "--version" || name === "-v") {
  const { readFileSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const pkg = JSON.parse(
    readFileSync(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8"),
  );
  console.log(pkg.version);
  process.exit(0);
}

const resolved = COMMANDS[name] ?? COMMANDS[ALIASES[name]];
if (!resolved) {
  console.error(`Unknown command: ${name}\n`);
  console.error(HELP.trim());
  process.exit(1);
}

const mod = await import(resolved);
try {
  await mod.run(rest);
} catch (err) {
  if (typeof mod.onError === "function") mod.onError(err);
  else console.error(`${name} failed:`, err.message);
  process.exit(1);
}
