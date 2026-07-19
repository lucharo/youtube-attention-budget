# Attention Budget for YouTube

A Chrome and Firefox extension for budgeting attention one piece of content at a time.

## What It Does

- sets independent video-count and watch-time budgets in a rolling 24-hour window;
- pauses each new video before it enters the budget;
- pauses active playback when the time budget is exhausted;
- supports optional PIN-protected strict mode for accountability;
- lets you whitelist repeat-use videos, such as music, from both budgets;
- tracks local attention history and approximate watched time;
- optionally enables Minimal YouTube / Human curation mode, replacing algorithmic discovery with search, Watch Later, subscriptions, and history;
- keeps Shorts blocking as a separate setting.

The default is 10 videos with watch-time budgeting off.

When upgrading from versions that did not timestamp watch increments, historical totals remain visible but are not charged to the new rolling time budget because their exact watch times cannot be verified.

## Development

Requirements: [Bun](https://bun.sh/), the `zip` CLI, and a Chromium- or Firefox-based browser.

```bash
bun install --frozen-lockfile
bun run release:check
```

`release:check` runs the tests, builds both targets, lints Firefox with warnings as
errors, verifies package and manifest versions, checks both ZIP archives, checks the
GitHub Actions files are parseable and structurally complete, and requires all store
assets at their exact dimensions.

Build outputs:

- `dist/chrome` and its Chrome Web Store ZIP;
- `dist/firefox` and its Firefox Add-ons ZIP.

Load `dist/chrome` through `chrome://extensions` with Developer Mode enabled. Load `dist/firefox/manifest.json` through `about:debugging#/runtime/this-firefox`.

## Private Windows

Browsers require users to grant private/incognito access manually. The popup reports whether that permission is active. Regular and private windows share one attention budget when permission is granted.

## Strict Mode

Strict mode is an accountability tool, not a security boundary. Ask someone you trust to set and retain the PIN. The browser can still disable or remove an ordinary consumer extension; only managed enterprise policy can prevent that.

## Privacy

All settings and attention history remain in local extension storage. See [PRIVACY.md](./PRIVACY.md).

## Release

The controlled Chrome Web Store and Firefox Add-ons process is documented in
[store/launch.md](./store/launch.md). Tagging a version builds a GitHub release;
store submission remains a separate manual, environment-protected workflow.

## Inspiration

Human curation and the proactive search-first presentation were inspired by [Minimal YouTube](https://github.com/ephraimduncan/minimal-youtube) and [Luis Chaves Rodriguez's fork](https://github.com/lucharo/minimal-youtube). This project uses its own implementation and assets. See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).
