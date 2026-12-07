// A lightweight on-page SEO / readability rubric, modeled on the publicly
// documented checks in Yoast's open-source `yoastseo` analysis library
// (github.com/Yoast/javascript) — word count, meta description length,
// subheading count, paragraph length, keyphrase presence in the title.
//
// Yoast's actual library is GPL-3.0; rather than bundle GPL code, this
// re-implements its well-known thresholds as a small standalone script with no
// dependencies, and reads every threshold from config so you can set your own
// editorial standard.
//
// It grades the rendered HTML a reader (and a crawler) actually receives, so it
// works against any stack — static site, CMS, framework, hand-written HTML.

import { loadConfig, describeConfig } from "../config.mjs";
import { fetchSitemapUrls } from "../sitemap.mjs";
import { parseArgs, helpAndExit } from "../args.mjs";

const HELP = `
openseo on-page — grade pages against a Yoast-style on-page rubric: word count,
title and meta description length, subheadings, paragraph length, internal
links, image alt text and FAQ schema.

Usage:
  openseo on-page [options] [url ...]

With no URLs, it reads them from your sitemap and keeps the ones matching
onPage.include (all of them when that list is empty).

Options:
  --include <substr>   Only grade URLs containing this string. Repeatable.
                       Overrides config onPage.include.
  --keyphrase <text>   Also check that this phrase appears in the title, the
                       H1, the meta description and the first paragraph.
  --limit <n>          Stop after n pages.
  --json               Machine-readable output.
  --quiet              Only print pages with a warning or failure.
  --config <path>      Config file to use. Default: ./openseo.config.json
  --print-config       Show the resolved config and exit.
  --help

Thresholds live in config under onPage.thresholds:
  wordCountPass, wordCountWarn, metaDescriptionMin, metaDescriptionMax,
  titleMax, minSubheadings, maxParagraphWords, minInternalLinks,
  minImagesWithAlt

Exits non-zero if any check fails (a warning alone does not fail the run), so
it works as a CI gate on a content directory.

Examples:
  openseo on-page --include /blog/
  openseo on-page https://www.example.com/blog/my-post
  openseo on-page --keyphrase "wide-format printing" --json
`;

const strip = (html) =>
  html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");

const text = (html) =>
  strip(html)
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&rsquo;/g, "'")
    .replace(/&quot;|&ldquo;|&rdquo;/g, '"')
    .replace(/\s+/g, " ")
    .trim();

const words = (s) => s.trim().split(/\s+/).filter(Boolean).length;

function attr(html, pattern) {
  return html.match(pattern)?.[1] ?? null;
}

/** The main content region, when the page marks one. Keeps nav and footer
 *  boilerplate out of the word count and the paragraph-length check. */
function mainRegion(html) {
  const cleaned = strip(html);
  for (const tag of ["article", "main"]) {
    const m = cleaned.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"));
    if (m && words(text(m[1])) > 50) return m[1];
  }
  return cleaned;
}

export function gradeHtml(html, { thresholds, keyphrase = null, origin = null }) {
  const t = thresholds;
  const body = mainRegion(html);
  const bodyText = text(body);
  const total = words(bodyText);

  const title = attr(html, /<title[^>]*>([^<]*)<\/title>/i)?.trim() ?? "";
  const description =
    attr(html, /<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) ??
    attr(html, /<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i) ??
    "";

  const h1s = [...body.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/gi)].map((m) => text(m[1]));
  const subheadings = [...body.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/gi)].map((m) => text(m[1]));

  const paragraphs = [...body.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)]
    .map((m) => text(m[1]))
    .filter(Boolean);
  const longestParagraph = paragraphs.length ? Math.max(...paragraphs.map(words)) : 0;

  const hrefs = [...body.matchAll(/<a[^>]+href=["']([^"']+)["']/gi)].map((m) => m[1]);
  const internal = hrefs.filter((h) => {
    if (h.startsWith("#") || h.startsWith("mailto:") || h.startsWith("tel:")) return false;
    if (h.startsWith("/")) return true;
    if (!origin) return false;
    try {
      return new URL(h).host === new URL(origin).host;
    } catch {
      return false;
    }
  });
  const external = hrefs.filter((h) => /^https?:\/\//i.test(h) && !internal.includes(h));

  const images = [...body.matchAll(/<img[^>]*>/gi)].map((m) => m[0]);
  const withAlt = images.filter((img) => /\salt=["'][^"']+["']/i.test(img));

  const hasFaqSchema = /"@type"\s*:\s*"FAQPage"/i.test(html);
  const jsonLdTypes = [
    ...html.matchAll(/"@type"\s*:\s*"([A-Za-z]+)"/g),
  ].map((m) => m[1]);

  const status = (ok, warnOnly = true) => (ok ? "pass" : warnOnly ? "warn" : "fail");

  const checks = [
    {
      name: "Word count",
      value: `${total} words`,
      status: total >= t.wordCountPass ? "pass" : total >= t.wordCountWarn ? "warn" : "fail",
      detail: `Target ${t.wordCountPass}+ words; under ${t.wordCountWarn} is thin.`,
    },
    {
      name: "Title length",
      value: `${title.length} chars`,
      status: title.length === 0 ? "fail" : status(title.length <= t.titleMax),
      detail: `Keep under ~${t.titleMax} characters so it does not truncate in search results.`,
    },
    {
      name: "Meta description length",
      value: description ? `${description.length} chars` : "missing",
      status:
        description.length === 0
          ? "fail"
          : status(
              description.length >= t.metaDescriptionMin &&
                description.length <= t.metaDescriptionMax,
            ),
      detail: `Yoast rubric: ${t.metaDescriptionMin}-${t.metaDescriptionMax} characters.`,
    },
    {
      name: "Exactly one H1",
      value: `${h1s.length} found`,
      status: h1s.length === 1 ? "pass" : "fail",
      detail: "One H1 per page; everything below it is an H2 or deeper.",
    },
    {
      name: "Subheadings (H2)",
      value: `${subheadings.length}`,
      status: status(subheadings.length >= t.minSubheadings),
      detail: `At least ${t.minSubheadings} distinct H2s gives answer engines clean extraction points.`,
    },
    {
      name: "Longest paragraph",
      value: `${longestParagraph} words`,
      status: status(longestParagraph <= t.maxParagraphWords),
      detail: `Yoast rubric: flag any paragraph over ${t.maxParagraphWords} words.`,
    },
    {
      name: "Internal links",
      value: `${internal.length}`,
      status: status(internal.length >= t.minInternalLinks),
      detail: `At least ${t.minInternalLinks} links to your own related pages.`,
    },
    {
      name: "Outbound links",
      value: `${external.length}`,
      status: status(external.length >= 1),
      detail: "At least one citation to a source outside your own site.",
    },
    {
      name: "Images with alt text",
      value: `${withAlt.length}/${images.length}`,
      status:
        images.length === 0
          ? status(t.minImagesWithAlt === 0)
          : status(withAlt.length === images.length && withAlt.length >= t.minImagesWithAlt),
      detail: "Every <img> needs descriptive alt text.",
    },
    {
      name: "Structured data",
      value: jsonLdTypes.length ? [...new Set(jsonLdTypes)].slice(0, 5).join(", ") : "none",
      status: status(jsonLdTypes.length > 0),
      detail: "JSON-LD for the page type; FAQPage where the page answers questions.",
    },
  ];

  if (hasFaqSchema || /\bfaq\b/i.test(bodyText.slice(0, 20000))) {
    checks.push({
      name: "FAQPage schema",
      value: hasFaqSchema ? "present" : "absent",
      status: status(hasFaqSchema),
      detail: "The page reads like it has FAQs; mark them up as FAQPage.",
    });
  }

  if (keyphrase) {
    const kp = keyphrase.toLowerCase();
    const firstParagraph = paragraphs[0] ?? "";
    const where = [
      ["title", title],
      ["H1", h1s.join(" ")],
      ["meta description", description],
      ["first paragraph", firstParagraph],
      ["a subheading", subheadings.join(" ")],
    ].filter(([, v]) => v.toLowerCase().includes(kp));
    checks.push({
      name: `Keyphrase "${keyphrase}"`,
      value: where.length ? where.map(([k]) => k).join(", ") : "not found",
      status: where.length >= 3 ? "pass" : where.length ? "warn" : "fail",
      detail: "Should appear in the title, the H1, the meta description and the opening paragraph.",
    });
  }

  return { total, title, checks };
}

export async function run(argv) {
  const args = parseArgs(argv);
  if (args.has("--help") || args.has("-h")) helpAndExit(HELP);

  const config = loadConfig({ configPath: args.value("--config") });
  if (args.has("--print-config")) {
    console.log(describeConfig(config));
    return;
  }

  const thresholds = config.onPage.thresholds;
  const keyphrase = args.value("--keyphrase");
  const asJson = args.has("--json");
  const quiet = args.has("--quiet");
  const limit = args.number("--limit", Infinity);

  const includeFlags = args.raw
    .map((a, i) => (a === "--include" ? args.raw[i + 1] : null))
    .filter((v) => v && !v.startsWith("--"));
  const include = includeFlags.length ? includeFlags : config.onPage.include;

  const base = (config.onPage.baseUrl ?? config.siteUrl).replace(/\/$/, "");

  let urls = args.positional(["--include", "--keyphrase", "--limit", "--config"]);
  if (!urls.length) {
    const sitemapUrls = await fetchSitemapUrls(config.sitemapUrl);
    urls = sitemapUrls.filter((u) => !include.length || include.some((s) => u.includes(s)));
    // Fetch from baseUrl rather than the sitemap's own origin, so the same
    // sitemap can be graded against a staging or local build.
    urls = urls.map((u) => {
      try {
        return `${base}${new URL(u).pathname}`;
      } catch {
        return u;
      }
    });
  }
  urls = urls.slice(0, limit === Infinity ? undefined : limit);

  if (!urls.length) {
    console.error(
      "No URLs to grade. Pass URLs as arguments, or set onPage.include / --include to something your sitemap contains.",
    );
    process.exitCode = 1;
    return;
  }

  const icon = { pass: "+", warn: "!", fail: "x" };
  let failCount = 0;
  let warnCount = 0;
  const report = [];

  for (const url of urls) {
    let html;
    try {
      const res = await fetch(url, { headers: { "user-agent": "openseo" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      html = await res.text();
    } catch (err) {
      failCount++;
      report.push({ url, error: err.message });
      if (!asJson) console.log(`\n${url}\n  x could not fetch: ${err.message}`);
      continue;
    }

    const graded = gradeHtml(html, { thresholds, keyphrase, origin: url });
    const fails = graded.checks.filter((c) => c.status === "fail");
    const warns = graded.checks.filter((c) => c.status === "warn");
    failCount += fails.length;
    warnCount += warns.length;
    report.push({ url, words: graded.total, title: graded.title, checks: graded.checks });

    if (asJson) continue;
    if (quiet && !fails.length && !warns.length) continue;
    console.log(`\n${url}  (${graded.total} words)`);
    for (const c of graded.checks) {
      if (quiet && c.status === "pass") continue;
      console.log(`  ${icon[c.status]} ${c.name}: ${c.value}`);
      if (c.status !== "pass") console.log(`      ${c.detail}`);
    }
  }

  if (asJson) {
    console.log(JSON.stringify({ pages: report, warnings: warnCount, failures: failCount }, null, 2));
  } else {
    console.log(
      `\n${urls.length} page(s) checked — ${warnCount} warning(s), ${failCount} failure(s).`,
    );
  }
  if (failCount > 0) process.exitCode = 1;
}
