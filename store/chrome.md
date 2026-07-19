# Chrome Web Store Listing

## Name

Attention Budget for YouTube

## Summary

Budget how many videos you admit and how long you watch, with optional strict mode and human-curated YouTube.

## Description

Attention Budget makes each new piece of YouTube content a conscious choice.

- Set a video-count budget, watch-time budget, or both.
- Use a rolling 24-hour window rather than a midnight reset.
- Pause new videos before they enter the budget.
- Whitelist videos you watch often, such as music, so they use neither budget.
- Ask an accountability partner to hold the strict-mode PIN.
- Replace the recommendation feed with search, Watch Later, subscriptions, and history through optional Minimal YouTube / Human curation mode.
- Keep all settings and history local to the browser.

## Permission Justification

- `storage`: saves local settings, whitelisted videos, and attention history.
- YouTube content-script access: displays admission gates and Human curation controls.
- `i.ytimg.com`: displays saved video thumbnails in local history.

Rejecting a video closes only that sender tab with `chrome.tabs.remove()`. Chrome does not
require the broad `tabs` permission for that operation, so the extension does not request it.

## Release Checklist

- Upload `dist/attention-budget-for-youtube-0.2.0-chrome.zip`.
- Use `https://github.com/lucharo/youtube-attention-budget/blob/main/PRIVACY.md` for the privacy-policy field.
- Upload the screenshots and promotional tile listed in `store/launch.md`.
- Confirm private-window wording does not imply automatic incognito access.
