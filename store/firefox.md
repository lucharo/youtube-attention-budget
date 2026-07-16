# Firefox Add-ons Listing

## Name

Attention Budget for YouTube

## Summary

Budget content choices and watched time with local history, strict mode, whitelisted videos, and optional Human curation.

## Description

Attention Budget makes each new piece of YouTube content a conscious choice. Configure a rolling video-count budget, watch-time budget, or both. Strict mode lets an accountability partner retain the PIN needed to exceed limits or weaken protection.

Minimal YouTube / Human curation mode optionally replaces the recommendation feed with deliberate paths: search, Watch Later, subscriptions, YouTube History, and local Budget History.

All settings and history remain in Firefox extension storage.

## Permission Justification

- `storage`: saves local settings, whitelisted videos, and attention history.
- YouTube content-script access: displays admission gates and Human curation controls.
- `i.ytimg.com`: displays saved video thumbnails in local history.

Rejecting a video closes only that sender tab with `chrome.tabs.remove()` through Firefox's
Chrome-compatible API. That operation does not require the broad `tabs` permission, so the
extension does not request it.

## Release Checklist

- Upload `dist/attention-budget-for-youtube-0.2.0-firefox.zip`.
- Submit source from the matching Git commit if Mozilla requests source review.
- Use `https://github.com/lucharo/youtube-attention-budget/blob/main/PRIVACY.md` for the privacy-policy field.
- Validate temporary installation from `dist/firefox/manifest.json`.
