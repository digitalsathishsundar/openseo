import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { loadConfig, DEFAULTS } from "../src/config.mjs";
import { gradeHtml } from "../src/commands/on-page.mjs";
import { checkPage } from "../src/commands/rendering.mjs";
import { sample } from "../src/sitemap.mjs";

function withConfigFile(contents) {
  const dir = mkdtempSync(join(tmpdir(), "openseo-test-"));
  const path = join(dir, "openseo.config.json");
  writeFileSync(path, JSON.stringify(contents));
  return path;
}

test("defaults resolve without any config file", () => {
  const config = loadConfig({ configPath: undefined });
  assert.equal(config.siteUrl.endsWith("/"), true);
  assert.equal(config.sitemapUrl, new URL("sitemap.xml", config.siteUrl).toString());
  assert.equal(config.host, new URL(config.siteUrl).host);
});

test("config file overrides defaults and derives the rest", () => {
  const path = withConfigFile({ siteUrl: "https://blog.test.dev" });
  const config = loadConfig({ configPath: path });
  assert.equal(config.siteUrl, "https://blog.test.dev/");
  assert.equal(config.host, "blog.test.dev");
  assert.equal(config.sitemapUrl, "https://blog.test.dev/sitemap.xml");
  assert.equal(config.searchConsole.siteUrl, "https://blog.test.dev/");
  // Untouched branches keep their defaults.
  assert.equal(config.onPage.thresholds.titleMax, DEFAULTS.onPage.thresholds.titleMax);
});

test("env vars beat the config file, and numbers stay numbers", () => {
  const path = withConfigFile({ siteUrl: "https://from-file.test", searchConsole: { sampleSize: 5 } });
  process.env.OPENSEO_SITE_URL = "https://from-env.test/";
  process.env.OPENSEO_SC_SAMPLE_SIZE = "40";
  try {
    const config = loadConfig({ configPath: path });
    assert.equal(config.siteUrl, "https://from-env.test/");
    assert.equal(config.searchConsole.sampleSize, 40);
    assert.equal(typeof config.searchConsole.sampleSize, "number");
  } finally {
    delete process.env.OPENSEO_SITE_URL;
    delete process.env.OPENSEO_SC_SAMPLE_SIZE;
  }
});

test("a missing explicit config file is an error, not a silent default", () => {
  assert.throws(() => loadConfig({ configPath: "/nope/openseo.config.json" }), /not found/);
});

const PAGE = `
<html><head>
<title>How to wash a cast iron pan without ruining it</title>
<meta name="description" content="Soap is fine on cast iron. ${"Here is why it is fine. ".repeat(5)}">
<link rel="canonical" href="https://example.test/cast-iron">
<script type="application/ld+json">{"@type":"Article"}</script>
</head><body><main>
<h1>How to wash a cast iron pan</h1>
<h2>One</h2><p>A cast iron pan ${"word ".repeat(60)}</p>
<h2>Two</h2><p>${"word ".repeat(60)}</p>
<h2>Three</h2><p>${"word ".repeat(60)}</p>
<h2>Four</h2><p>${"word ".repeat(60)}</p>
<a href="/seasoning">seasoning</a><a href="/rust">rust</a><a href="/stove">stove</a>
<a href="https://outside.test/study">a study</a>
<img src="/pan.jpg" alt="a seasoned pan">
</main></body></html>`;

test("on-page rubric grades a reasonable page", () => {
  const { checks, total } = gradeHtml(PAGE, {
    thresholds: { ...DEFAULTS.onPage.thresholds, wordCountPass: 200, wordCountWarn: 100 },
    origin: "https://example.test/cast-iron",
  });
  const by = Object.fromEntries(checks.map((c) => [c.name, c]));
  assert.ok(total > 200);
  assert.equal(by["Exactly one H1"].status, "pass");
  assert.equal(by["Subheadings (H2)"].status, "pass");
  assert.equal(by["Internal links"].status, "pass");
  assert.equal(by["Outbound links"].status, "pass");
  assert.equal(by["Images with alt text"].status, "pass");
  assert.equal(by["Word count"].status, "pass");
  assert.equal(checks.every((c) => c.status !== "fail"), true);
});

test("on-page rubric fails a page with no title and two H1s", () => {
  const { checks } = gradeHtml("<html><body><h1>a</h1><h1>b</h1><p>short</p></body></html>", {
    thresholds: DEFAULTS.onPage.thresholds,
  });
  const by = Object.fromEntries(checks.map((c) => [c.name, c]));
  assert.equal(by["Title length"].status, "fail");
  assert.equal(by["Exactly one H1"].status, "fail");
  assert.equal(by["Meta description length"].status, "fail");
});

test("keyphrase check looks in all the right places", () => {
  const { checks } = gradeHtml(PAGE, {
    thresholds: DEFAULTS.onPage.thresholds,
    keyphrase: "cast iron",
  });
  const kp = checks.find((c) => c.name.startsWith("Keyphrase"));
  assert.equal(kp.status, "pass");
  assert.match(kp.value, /title/);
  assert.match(kp.value, /H1/);
});

test("rendering audit passes a complete response", () => {
  const headers = new Headers();
  const { checks } = checkPage(PAGE, 200, headers, {
    expectNoindex: false,
    expectStatus: 200,
    minMetaDescriptionLength: 50,
  });
  assert.equal(checks.every((c) => c.pass), true, JSON.stringify(checks.filter((c) => !c.pass)));
});

test("rendering audit honours the X-Robots-Tag header over the meta tag", () => {
  const headers = new Headers({ "x-robots-tag": "noindex" });
  const { checks } = checkPage(PAGE, 200, headers, {
    expectNoindex: true,
    expectStatus: 200,
    minMetaDescriptionLength: 50,
  });
  const robots = checks.find((c) => c.name.includes("noindex"));
  assert.equal(robots.pass, true);
  assert.match(robots.detail, /X-Robots-Tag/);
});

test("rendering audit warns when the title streams after </head>", () => {
  const html = "<html><head><meta charset=\"utf-8\"></head><body><title>Late</title></body></html>";
  const { warnings } = checkPage(html, 200, new Headers(), {
    expectNoindex: false,
    expectStatus: 200,
    minMetaDescriptionLength: 50,
  });
  assert.equal(warnings.length, 1);
});

test("sampling is evenly spaced, not the first n", () => {
  const items = Array.from({ length: 100 }, (_, i) => i);
  assert.deepEqual(sample(items, 4), [0, 25, 50, 75]);
  assert.deepEqual(sample([1, 2], 5), [1, 2]);
  assert.equal(sample(items, Infinity).length, 100);
});
