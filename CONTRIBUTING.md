# Contributing

Issues and pull requests are welcome.

## Ground rules

- **Node standard library first.** Three of the four commands have zero
  dependencies and that is a feature. `google-auth-library` is the single
  exception, it is optional, and it is imported lazily. A PR that adds a
  dependency needs to explain why the standard library cannot do the job.
- **No site-specific logic.** Every host, path, project id and threshold comes
  from config. If a check only makes sense for one site's URL structure, it
  belongs in that site's repo, not here.
- **Nothing credential-shaped in the repo.** No keys, tokens, service-account
  JSON or `.env` files, not even in examples or test fixtures. Use obviously
  fake values.
- **Exit codes matter.** These commands run in CI. A failure exits non-zero; a
  warning does not.

## Working on it

```bash
git clone <repo> && cd openseo
node --test test/          # no install needed
node bin/openseo.mjs --help
```

Add a test for anything you change in the rubric or the rendering checks —
`test/openseo.test.mjs` covers both with plain HTML fixtures, so a new check is
usually a few lines.

## Adding a check

Keep each command a single file under `src/commands/`, exporting `run(argv)` and
a pure, testable function for the analysis itself (`gradeHtml`, `checkPage`).
Register it in `bin/openseo.mjs`, give it a `--help` that runs before any config
or network access, document its config keys in the README table, and add
defaults to `src/config.mjs` plus the example config.

## Commit messages

Say what changed and why, in a sentence. No format requirements.
