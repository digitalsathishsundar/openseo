// A standing JS-SEO rendering audit: the critical elements a crawler — or an
// LLM that skips rendering, which most do — needs to see in the RAW HTTP
// response, before any JavaScript runs. Title, meta description, canonical,
// exactly one H1, and the right robots directive.
//
// All five can quietly drift out of the response HTML when a page component
// moves client-side or starts setting metadata from client state. This fetches
// the plain response the way a crawler's first pass does, with no JS execution
// at all, so a regression fails loudly in CI instead of being noticed weeks
// later in a search-results page.
//
// Routes come from the site's own sitemap.xml rather than from any framework
// internals, so it tests exactly what a crawler would be handed.

import { loadConfig, describeConfig } from "../config.mjs";
import { fetchSitemapUrls, sample } from "../sitemap.mjs";
import { parseArgs, helpAndExit } from "../args.mjs";

const HELP = `
openseo rendering — assert that title, description, canonical, a single H1 and
the robots directive are present in the raw HTML response, with no JavaScript.

Usage:
  openseo rendering [options]

Options:
  --base <url>       Origin to audit. Default: config rendering.baseUrl
                     (http://localhost:3000) — this check is most useful
                     against a local build, before you deploy.
  --all              Audit every sitemap URL instead of sampling each route
                     group.
  --sample <n>       URLs per route group. Default: config
                     rendering.sampleSize (3).
  --config <path>    Config file to use. Default: ./openseo.config.json
  --print-config     Show the resolved config and exit.
  --help

Route groups are the first path segment, so a site with hundreds of generated
pages is covered by a handful of requests per template rather than one per URL.

Pages that SHOULD be noindex (a filtered duplicate, a 404) are asserted in the
opposite direction. List them in config under rendering.noindexChecks:

  "noindexChecks": [
    { "path": "/search?q=example", "expectStatus": 200 },
    { "path": "/this-page-does-not-exist", "expectStatus": 404 }
  ]

Exits non-zero on any failing check, so it works as a CI gate.

Examples:
  openseo rendering
  openseo rendering --base https://www.example.com --all
  openseo rendering --sample 1    # fast smoke test
`;

async function fetchPage(base, path) {
  const res = await fetch(`${base}${path}`, {
    redirect: "manual",
    headers: { "user-agent": "openseo" },
  });
  return { status: res.status, text: await res.text(), headers: res.headers };
}

function groupRoute(path) {
  if (path === "/") return "home";
  return path.split("/").filter(Boolean)[0] ?? "root";
}

function headSection(html) {
  const end = html.indexOf("</head>");
  return end >= 0 ? html.slice(0, end) : html;
}

function attr(html, pattern) {
  return html.match(pattern)?.[1] ?? null;
}

export function checkPage(html, status, headers, opts) {
  const { expectNoindex, expectStatus, minMetaDescriptionLength } = opts;
  const checks = [];
  const warnings = [];
  const head = headSection(html);
  const headEndIdx = html.indexOf("</head>");

  checks.push({
    name: "HTTP status",
    pass: status === expectStatus,
    detail: `${status} (expected ${expectStatus})`,
  });

  // Searched across the FULL document, not just before </head>. A route whose
  // metadata depends on request-time data may stream an initial shell before
  // its <head> tags resolve — real browsers and Google's renderer both
  // relocate a <title>/<meta>/<link> found after a premature </head> per the
  // HTML5 parsing spec, so it is still a pass. A naive head-only split (the
  // exact failure mode JS-SEO audits warn about) would report a false
  // negative; the "arrived late" warning below covers the real risk instead.
  const titleMatch = html.match(/<title[^>]*>([^<]*)<\/title>/i);
  checks.push({
    name: "Title present in response",
    pass: Boolean(titleMatch && titleMatch[1].trim().length > 0),
    detail: titleMatch ? `"${titleMatch[1]}" (${titleMatch[1].length} chars)` : "missing",
  });
  if (titleMatch && headEndIdx >= 0 && html.indexOf(titleMatch[0]) > headEndIdx) {
    warnings.push(
      "Title arrived after </head> in the raw stream (dynamic route, not statically prerenderable) — fine for spec-compliant parsers, risky for naive ones.",
    );
  }

  const desc =
    attr(html, /<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) ??
    attr(html, /<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i);
  checks.push({
    name: "Meta description present in response",
    pass: Boolean(desc && desc.length >= minMetaDescriptionLength),
    detail: desc ? `${desc.length} chars` : "missing",
  });

  const canonical = attr(
    html,
    /<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']*)["']/i,
  );
  checks.push({
    name: "Canonical tag present in response",
    pass: Boolean(canonical),
    detail: canonical ?? "missing",
  });

  const h1Count = (html.match(/<h1[\s>]/gi) ?? []).length;
  checks.push({
    name: "Exactly one H1 in response HTML",
    pass: h1Count === 1,
    detail: `${h1Count} found`,
  });

  // The X-Robots-Tag header is checked first and is authoritative when
  // present — it arrives before any body byte, so it is immune to the
  // streaming-order issue entirely. The in-HTML <meta name="robots"> is the
  // fallback signal for routes that do not set the header.
  const headerRobots = headers.get("x-robots-tag");
  const metaRobots = attr(
    head,
    /<meta[^>]+name=["']robots["'][^>]+content=["']([^"']*)["']/i,
  );
  const effectiveRobots = headerRobots ?? metaRobots ?? "index, follow (default)";
  const isNoindex = effectiveRobots.includes("noindex");
  checks.push({
    name: expectNoindex ? "Correctly noindex'd" : "Not accidentally noindex'd",
    pass: expectNoindex ? isNoindex : !isNoindex,
    detail: `${effectiveRobots}${headerRobots ? " (via X-Robots-Tag header)" : metaRobots ? " (via meta tag)" : ""}`,
  });

  return { checks, warnings };
}

export async function run(argv) {
  const args = parseArgs(argv);
  if (args.has("--help") || args.has("-h")) helpAndExit(HELP);

  const config = loadConfig({ configPath: args.value("--config") });
  if (args.has("--print-config")) {
    console.log(describeConfig(config));
    return;
  }

  const base = (args.value("--base", config.rendering.baseUrl) ?? "").replace(/\/$/, "");
  const sampleSize = args.has("--all")
    ? Infinity
    : args.number("--sample", config.rendering.sampleSize);
  const noindexChecks = config.rendering.noindexChecks ?? [];
  const minMetaDescriptionLength = config.rendering.minMetaDescriptionLength;

  console.log(`Fetching sitemap from ${base}/sitemap.xml ...`);
  let allUrls;
  try {
    allUrls = await fetchSitemapUrls(`${base}/sitemap.xml`);
  } catch (err) {
    console.error(`${err.message}. Is a server running at ${base}?`);
    process.exitCode = 1;
    return;
  }

  const paths = allUrls
    .map((u) => {
      try {
        return new URL(u).pathname;
      } catch {
        return null;
      }
    })
    .filter((p) => p && !p.endsWith(".xml"));

  const groups = new Map();
  for (const p of paths) {
    const g = groupRoute(p);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(p);
  }

  const sampled = [];
  for (const [group, urls] of groups) {
    for (const path of sample(urls, sampleSize))
      sampled.push({ path, group, expectNoindex: false, expectStatus: 200 });
  }
  for (const entry of noindexChecks) {
    sampled.push({
      path: entry.path,
      group: "noindex-check",
      expectNoindex: true,
      expectStatus: entry.expectStatus ?? 200,
    });
  }

  if (!sampled.length) {
    console.error("No URLs to check — the sitemap was empty.");
    process.exitCode = 1;
    return;
  }

  console.log(
    `Sampling ${sampled.length} URLs across ${groups.size} route groups` +
      `${noindexChecks.length ? ` (+ ${noindexChecks.length} noindex checks)` : ""}` +
      `${sampleSize === Infinity ? "" : " — pass --all for full coverage"}.\n`,
  );

  let failCount = 0;
  let warnCount = 0;
  for (const target of sampled) {
    const { status, text, headers } = await fetchPage(base, target.path);
    const { checks, warnings } = checkPage(text, status, headers, {
      expectNoindex: target.expectNoindex,
      expectStatus: target.expectStatus,
      minMetaDescriptionLength,
    });
    const failed = checks.filter((c) => !c.pass);
    warnCount += warnings.length;
    if (failed.length > 0) {
      failCount += failed.length;
      console.log(`x [${target.group}] ${target.path}`);
      for (const c of failed) console.log(`    ${c.name}: ${c.detail}`);
    } else {
      console.log(`${warnings.length ? "!" : "+"} [${target.group}] ${target.path}`);
    }
    for (const w of warnings) console.log(`    warn: ${w}`);
  }

  console.log(
    `\n${sampled.length} pages checked — ${failCount} failing check(s), ${warnCount} warning(s).`,
  );
  if (failCount > 0) process.exitCode = 1;
}
