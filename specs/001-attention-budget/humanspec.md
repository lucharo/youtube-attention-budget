# Attention Budget for YouTube

## Product Intent

Attention Budget for YouTube helps people make conscious choices about how much content they admit into their attention. It budgets both the number of distinct content choices and the actual time spent watching, rather than acting as a generic screen-time timer.

The extension must remain useful with ordinary YouTube and with other decluttering tools. Its optional Human curation mode removes algorithmic discovery surfaces while preserving deliberate paths chosen by the user or other humans.

## Finish Line

The project is finished when it is release-ready for both Chrome and Firefox, with one shared source tree, browser-specific build artifacts, clear onboarding, store-ready metadata, and the behavior below validated in both browsers.

## Budget Model

- Budgets use a rolling 24-hour window.
- Video-count and watch-time budgets can be enabled independently or together.
- When both are enabled, the first exhausted budget triggers enforcement.
- The default is 10 videos with the time budget disabled.
- Watch time means actual video playback time. Paused and skipped time does not count.
- A video normally consumes one count slot per rolling window. Repeat playback within that window adds watched time but not another count.
- A setting may change repeat playback to consume a new count on every new playback session.
- After the original entry leaves the rolling window, the video requires approval and consumes a count again.

## Admission And Enforcement

- A new, non-exempt video pauses and asks to enter the active budget before playback continues.
- Rejecting closes the tab.
- Reaching the count limit before admission shows an enforcement gate.
- Reaching the time limit during playback pauses the video and shows the same enforcement gate.
- Normal mode allows an explicit over-budget continuation.
- Strict mode requires the accountability PIN for over-budget continuation.
- A successful time-budget override applies to the current playback session so the user is not repeatedly interrupted.

## Strict Mode

- Strict mode is a friction and accountability mechanism, not a security boundary.
- The UI recommends asking another person to set and retain the PIN.
- While strict mode is active, the PIN is required to:
  - continue after either budget is exhausted;
  - increase either budget;
  - disable the extension or Human curation protection;
  - clear entries from the active rolling window;
  - add a video exemption;
  - turn off strict mode.
- Lowering a budget and removing an exemption do not require the PIN.
- The extension cannot prevent browser-level disabling or removal. Managed-browser enterprise policy is outside the consumer product scope.

## Exempt Videos

- Users can exempt individual videos.
- Exempt videos bypass admission prompts, count budgets, and time budgets.
- The watch-page prompt and popup provide a minimal route to manage exemptions.
- There is no automatic music detection and no channel or playlist exemption in this release.

## Human Curation

- Human curation is an independent toggle.
- When enabled, YouTube home becomes a search-first surface and algorithmic recommendation surfaces are hidden.
- Deliberate navigation remains available:
  - Search;
  - Watch Later;
  - Subscriptions;
  - YouTube History;
  - Budget History.
- Shorts blocking remains a separate setting.
- The implementation must coexist with ordinary YouTube and should avoid conflicts with other decluttering extensions.
- The About surface and README credit `minimal-youtube` by Ephraim Atta-Duncan and Luis Chaves Rodriguez's fork as inspiration for the proactive search-first presentation.

## Private Browsing

- Regular and private windows share one attention budget through extension storage.
- Browser policy requires the user to enable private/incognito access manually.
- The extension detects whether private access is allowed and shows a clear setup warning until it is enabled.
- The extension never claims private browsing is protected when browser permission is absent.

## Cross-Browser Release

- Product name: **Attention Budget for YouTube**.
- One shared implementation produces Chrome and Firefox packages.
- Chrome uses a Manifest V3 extension service worker.
- Firefox uses a Manifest V3 background script/event page.
- Store packages include icons, metadata, privacy disclosure, installation notes, and attribution.

## Acceptance Criteria

1. A user can enable count only, time only, or both budgets and see remaining values for the rolling 24-hour window.
2. A new video is paused until admitted; rejection closes its tab.
3. Count exhaustion gates admission and time exhaustion pauses active playback.
4. Normal mode permits an explicit override; strict mode requires the correct PIN.
5. Strict mode protects every weakening action listed above and recommends an accountability partner.
6. Repeat playback follows the configured counting policy while watch time always accumulates.
7. Exempt videos play without prompts and affect neither budget.
8. Human curation removes algorithmic discovery while preserving all deliberate navigation paths.
9. The popup and history surfaces explain count, time, exemptions, strict mode, and private-window coverage without clutter.
10. Chrome and Firefox builds install successfully and pass the core flows in isolated profiles.
11. The project contains release packages and store-facing documentation for both browsers.

## Non-Goals

- Preventing a user from removing or disabling an ordinary consumer extension.
- Reading the entire Watch Later library through the YouTube Data API.
- Automatically classifying music or other content for exemption.
- Syncing budgets to a remote account or server.
- Recommending algorithmically selected videos.
