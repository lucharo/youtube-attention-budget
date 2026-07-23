# Attention Budget for YouTube

> Attention is not only how long you spend. It is also how many different things
> you give it to.

Attention Budget turns YouTube into a deliberate choice. Before a new video plays,
it asks whether that video deserves a place in your rolling 24-hour budget.

Most screen-time tools measure duration. This extension also measures fragmentation:
the number of separate videos competing for your attention. Budget video count,
watched time, or both.

## What it does

- pauses each new video until you choose to admit it;
- tracks video count and approximate watched time locally;
- pauses when either enabled budget is exhausted;
- offers an optional accountability PIN through Strict mode;
- exempts videos you return to often, such as music;
- replaces algorithmic discovery with deliberate paths through optional Human curation.

Built for Chrome, Brave, Firefox, and Zen from one source tree.

## Privacy

Your settings and attention history stay in local extension storage. No analytics
are collected, and nothing is sold or sent to a remote account. See
[PRIVACY.md](./PRIVACY.md).

## Development

Requires [Bun](https://bun.sh/) and the `zip` CLI.

```bash
bun install --frozen-lockfile
bun run release:check
```

The release check tests and packages both browser targets and lints the Firefox build.

## Inspiration

The search-first Human curation mode was inspired by
[Minimal YouTube](https://github.com/ephraimduncan/minimal-youtube) and
[Luis Chaves Rodriguez's fork](https://github.com/lucharo/minimal-youtube). This
project uses its own implementation and assets; see
[THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).
