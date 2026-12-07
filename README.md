# OpenSEO

Four SEO checks you can run from a terminal or a CI job, against any website.

```
openseo on-page           Grade pages against a Yoast-style on-page rubric
openseo rendering         Assert title/description/canonical/H1/robots are in the raw HTML
openseo search-console    Index coverage, sitemap health and top queries from Google
openseo indexnow          Submit changed URLs to IndexNow
```

No framework, no CMS, no build step, no account. Everything is driven by your
site's own `sitemap.xml` and the HTML it actually serves, so it works the same
against a static site, a Next.js app, WordPress or hand-written HTML.

## Why this exists

Most SEO tooling is either a dashboard you pay for monthly, or a browser
extension that grades one page while you look at it. Neither fits the way sites
are actually built now: in a repo, deployed by CI, where the things that break
SEO are regressions.

Three regressions cause most of the damage, and all three are invisible in a
browser:

- **A tag disappears from the response HTML.** A page moves client-side, or
  starts setting its metadata from client state, and the title or canonical is
  no longer in the HTML a crawler is handed. It still looks perfect in DevTools,
  because DevTools shows you the DOM after JavaScript ran. Many crawlers — and
  most LLMs reading your page — never run it.
- **Google quietly picks a different canonical.** You never see this on your own
  site. It only exists inside Search Console.
- **A page ships thin.** Short, no subheadings, a 400-word paragraph, no
  internal links. Everybody knows the rubric; nobody runs it on every post.

These are exactly the checks a machine should do on every deploy. So: four small
scripts, one config file, exit codes that work as CI gates.

## Install

Node 20 or newer.

```bash
# Install straight from GitHub — this works today:
npm install -g github:digitalsathishsundar/openseo

# ...then, from anywhere:
openseo on-page --help
```

Or clone it and run it in place, with no install at all:

```bash
git clone https://github.com/digitalsathishsundar/openseo.git
cd openseo
node bin/openseo.mjs --help
```

> **On the npm name.** The bare `openseo` name on npm belongs to an unrelated
> package, so this publishes as `@sathishsundar/openseo` if and when it goes to
> npm. Until then, install from GitHub — `npm install -g openseo` would get you
> somebody else's code.

Or clone it and run the scripts directly — there is nothing to build:

```bash
git clone <this repo> && cd openseo
node bin/openseo.mjs --help
```

Only `openseo search-console` has a dependency (`google-auth-library`, declared
as optional). The other three commands use nothing but Node's standard library.

## Configure

Copy the example and set one field:

```bash
cp openseo.config.example.json openseo.config.json
```

```json
{ "siteUrl": "https://www.example.com/" }
```

That is enough for all four commands. Everything else is derived or defaulted:
`host`, `sitemapUrl`, the Search Console property and the on-page base URL all
come from `siteUrl` unless you set them explicitly.

Precedence, highest first:

1. CLI flags (`--base`, `--site`, `--sample`, …)
2. Environment variables (`OPENSEO_*`)
3. `./openseo.config.json`, or the file at `$OPENSEO_CONFIG`
4. Built-in defaults

Any command will show you what it resolved:

```bash
openseo on-page --print-config
```

### Config keys

| Key | Default | Meaning |
| --- | --- | --- |
| `siteUrl` | `https://www.example.com/` | Canonical origin, trailing slash. Everything below can be derived from it. |
| `host` | derived | Bare hostname, used as the IndexNow `host` and to filter sitemap URLs. |
| `sitemapUrl` | `<siteUrl>sitemap.xml` | Sitemap to read routes from. A `<sitemapindex>` is followed one level. |
| `searchConsole.siteUrl` | `siteUrl` | The property *exactly* as Search Console spells it: `https://www.example.com/` for a URL-prefix property, `sc-domain:example.com` for a Domain property. |
| `searchConsole.quotaProjectId` | `null` | Google Cloud project billed for quota. Required on the gcloud-user-credential path. |
| `searchConsole.sampleSize` | `12` | URLs inspected without `--all`. |
| `searchConsole.performanceDays` | `28` | Search-performance window. |
| `searchConsole.performanceRowLimit` | `20` | Query rows to pull. |
| `searchConsole.requestDelayMs` | `150` | Pause between URL Inspection calls (documented quota is 600/min). |
| `indexnow.endpoint` | `https://api.indexnow.org/indexnow` | Submission endpoint. Any participating engine's own endpoint also works. |
| `indexnow.keyDir` | `public` | Directory searched for a `<32-hex>.txt` key file. |
| `indexnow.key` | `null` | The key itself, if you would rather not keep a file. |
| `indexnow.keyLocation` | derived | Public URL of the key file. |
| `indexnow.sinceDays` | `2` | Default `--since` window. |
| `rendering.baseUrl` | `http://localhost:3000` | Origin to audit. This check is most valuable against a local build, before deploying. |
| `rendering.sampleSize` | `3` | URLs sampled per route group. |
| `rendering.minMetaDescriptionLength` | `50` | Shortest description counted as present. |
| `rendering.noindexChecks` | `[]` | Pages that *should* be noindex: `[{ "path": "/search?q=x", "expectStatus": 200 }]`. |
| `onPage.baseUrl` | `siteUrl` | Where pages are fetched from, so one sitemap can be graded against staging. |
| `onPage.include` | `[]` | Only grade sitemap URLs containing one of these substrings. Empty means all. |
| `onPage.thresholds.*` | see below | The rubric itself. |

On-page thresholds: `wordCountPass` (1500), `wordCountWarn` (800),
`metaDescriptionMin` (120), `metaDescriptionMax` (160), `titleMax` (65),
`minSubheadings` (4), `maxParagraphWords` (150), `minInternalLinks` (3),
`minImagesWithAlt` (1).

### Environment variables

`OPENSEO_CONFIG`, `OPENSEO_SITE_URL`, `OPENSEO_HOST`, `OPENSEO_SITEMAP_URL`,
`OPENSEO_SC_SITE_URL`, `OPENSEO_SC_QUOTA_PROJECT`, `OPENSEO_SC_SAMPLE_SIZE`,
`OPENSEO_SC_PERFORMANCE_DAYS`, `OPENSEO_INDEXNOW_ENDPOINT`,
`OPENSEO_INDEXNOW_KEY`, `OPENSEO_INDEXNOW_KEY_DIR`,
`OPENSEO_INDEXNOW_KEY_LOCATION`, `OPENSEO_INDEXNOW_SINCE_DAYS`,
`OPENSEO_BASE_URL`, `OPENSEO_RENDERING_SAMPLE_SIZE`, `OPENSEO_ONPAGE_BASE_URL`.

---

## `openseo on-page`

A lightweight on-page SEO and readability rubric, modeled on the publicly
documented checks in Yoast's open-source `yoastseo` analysis library: word
count, title and meta description length, subheading count, paragraph length,
internal and outbound links, image alt text, structured data, and optionally
keyphrase placement.

It grades the rendered HTML a reader actually receives, so it is
stack-independent. Word count and paragraph length are measured inside
`<article>` or `<main>` when the page marks one, so navigation and footer
boilerplate do not inflate the numbers.

```bash
# Every blog post in the sitemap
openseo on-page --include /blog/

# One page, with a target keyphrase
openseo on-page --keyphrase "wide-format printing" https://www.example.com/blog/vinyl

# Only show what needs attention
openseo on-page --include /guides/ --quiet

# Machine-readable, for a dashboard or a diff between deploys
openseo on-page --include /blog/ --json > on-page.json
```

Output:

```
https://www.example.com/blog/vinyl  (1842 words)
  + Word count: 1842 words
  + Title length: 58 chars
  ! Meta description length: 189 chars
      Yoast rubric: 120-160 characters.
  + Exactly one H1: 1 found
  + Subheadings (H2): 7
  x Longest paragraph: 214 words
      Yoast rubric: flag any paragraph over 150 words.
  + Internal links: 9
  ...
```

`+` pass, `!` warning, `x` failure. The command exits non-zero on a failure, so
it gates a deploy; warnings alone do not.

Yoast's own library is GPL-3.0. OpenSEO does not bundle or link it: the
thresholds are public, well documented, and re-implemented here from scratch
under MIT, with every number configurable.

## `openseo rendering`

Asserts that the five things a crawler needs are present in the **raw HTTP
response**, before any JavaScript runs:

1. the expected HTTP status
2. a non-empty `<title>`
3. a meta description
4. a canonical link
5. exactly one `<h1>`
6. the right robots directive — `X-Robots-Tag` header first, `<meta name="robots">` as fallback

Routes come from the sitemap and are grouped by first path segment, so a site
with thousands of generated pages is covered by a few requests per template
rather than one per URL. Sampling is evenly spaced through each group, not the
first N, so a problem that only affects later-generated pages is not missed.

```bash
# Against a local build, before deploying
npm run build && npm start &
openseo rendering

# Against production, full coverage
openseo rendering --base https://www.example.com --all

# Fast smoke test
openseo rendering --sample 1
```

Pages that *should* be noindex are asserted in the opposite direction. List them
in config:

```json
"rendering": {
  "noindexChecks": [
    { "path": "/search?q=example", "expectStatus": 200 },
    { "path": "/this-page-does-not-exist", "expectStatus": 404 }
  ]
}
```

One deliberate subtlety: a `<title>` or `<meta>` found *after* a premature
`</head>` still counts as a pass, because browsers and Google's renderer both
relocate it per the HTML5 parsing spec — but it raises a warning, because naive
parsers do not. A head-only text split, which is what most hand-rolled versions
of this check do, reports a false failure there.

Exits non-zero on any failing check.

## `openseo search-console`

Index coverage, sitemap health, canonical disagreements and top queries, straight
from the Google Search Console API. This answers the question the on-page rubric
cannot: the rubric grades what you wrote, this reports what Google did with it.

```bash
openseo search-console                    # summary + a sample of URL coverage
openseo search-console --all              # inspect every sitemap URL (slow)
openseo search-console --days 90
openseo search-console --all --json > gsc.json
```

Output includes an **index coverage** histogram, which URLs are indexed, and —
most useful — **canonical mismatches**, where Google has overridden your
canonical tag with its own pick. That one is invisible anywhere else.

### Credentials and scopes

The site must be a verified property in Search Console, and the identity you
authenticate as must have at least restricted access to it.

Authentication is Google Application Default Credentials, so either path works.

**Option A — your own Google account, via gcloud.** The Search Console APIs need
scopes a plain `gcloud auth application-default login` does not grant, so ask
for them explicitly:

```bash
gcloud auth application-default login --scopes=\
openid,\
https://www.googleapis.com/auth/userinfo.email,\
https://www.googleapis.com/auth/cloud-platform,\
https://www.googleapis.com/auth/webmasters.readonly
```

The user-credential path also needs a quota project, which is why every request
carries an `x-goog-user-project` header. Set it:

```json
"searchConsole": { "quotaProjectId": "my-gcp-project-id" }
```

**Option B — a service account.** Create one in a Google Cloud project, download
a key JSON, add the service account's email as a user on the Search Console
property, and point the environment at it:

```bash
export GOOGLE_APPLICATION_CREDENTIALS=/path/to/key.json
```

Never commit that file. `.gitignore` here already excludes the usual shapes.

Either way, enable both APIs in your Google Cloud project:
**Google Search Console API** (`searchconsole.googleapis.com`) and the
**Search Console API** v3 endpoints under `webmasters`.

Scopes used:

| Scope | Why |
| --- | --- |
| `https://www.googleapis.com/auth/webmasters.readonly` | Sitemaps list, Search Analytics, URL Inspection |
| `https://www.googleapis.com/auth/cloud-platform` | Attach the quota project on the user-credential path |

If you see `insufficient authentication scopes`, re-run the gcloud command
above. If you see a quota-project error, set `searchConsole.quotaProjectId`.

> Note on the property string: a Domain property must be written as
> `sc-domain:example.com`, not as a URL. A URL-prefix property must include the
> trailing slash and must match the scheme and `www` exactly as verified.

## `openseo indexnow`

Submits URLs to IndexNow, which Bing, Yandex, Naver and Seznam consume (and
DuckDuckGo through Bing). This is the modern replacement for the old sitemap
"ping": Google retired its ping endpoint in 2023 and does not support IndexNow,
so for Google your sitemap's `lastmod` remains the only signal.

```bash
# Dry run first, always
openseo indexnow --dry-run

# URLs whose sitemap lastmod is within 2 days (the default)
openseo indexnow

# First run, or a re-sync after a migration
openseo indexnow --all

# A change that touched many pages without changing their data
openseo indexnow --match /blog/
```

`--match` exists because `lastmod` is the wrong selector for an edit that
changes many pages at once without changing the data behind them — a new byline
on every post, say. Those URLs keep their old `lastmod`, so `--since` selects
nothing and `--all` would submit the whole site.

### Getting a key

Generate 32 hex characters and serve them as a plain-text file at your site
root, so that `https://your-host/<key>.txt` returns exactly that string:

```bash
KEY=$(openssl rand -hex 16)
echo -n "$KEY" > public/$KEY.txt
```

The key is **public by design** — IndexNow validates it by fetching that URL —
so it belongs in your web-served directory, and there is no secret to manage.
`openseo indexnow` discovers it from `indexnow.keyDir`, or takes it from `--key`
/ `OPENSEO_INDEXNOW_KEY`.

HTTP 200 means received; 202 means received and the key will be validated.
Anything else is usually a key that is not reachable at `keyLocation`.

## In CI

```yaml
- run: npm install -g github:digitalsathishsundar/openseo
- run: npm run build && npm start &
- run: npx wait-on http://localhost:3000
- run: openseo rendering                  # fails the build on a missing canonical
- run: openseo on-page --include /blog/ --quiet
```

And after a successful deploy:

```yaml
- run: openseo indexnow --since 1
```

## Tests

```bash
node --test test/
```

No test dependencies. The rubric, the rendering checks, sitemap sampling and
config precedence are all covered.

## Where this came from

These checks were written for [Funding Library](https://www.fundinglibrary.online),
a prop-trading-firm comparison site, where they run against ~230 URLs on every
deploy. They are extracted here because the checks themselves have nothing to do
with that subject matter — a canonical tag that points at a redirect, a title
that renders only after JavaScript, a sitemap full of URLs Google has never
crawled, are everyone's problems.

A couple of the thresholds carry that origin: `wordCountPass` defaults to 1,500
because that site's guides are long-form, and `onPage.include` defaults to
`/blog/`. Both are config — change them and nothing else cares.

## Contributing

Issues and pull requests are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).
Bug reports are most useful with the command you ran and the output you got.

## License

MIT, © Sathish Sundar. See [LICENSE](LICENSE).
