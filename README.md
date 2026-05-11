# YouTube Daily Budget

A greenfield Chrome MV3 extension for making YouTube more deliberate:

- set a local daily video limit
- prompt before each new YouTube watch-page video is added to today's budget
- close the tab when the video is rejected
- mark accepted videos as finished when playback reaches the end
- track approximate watched time for budgeted videos
- keep a local ledger of budgeted and completed videos
- cover the YouTube home recommendation feed with a YouTube-like search-first page
- show today's budget and last-7-day stats beside search
- link directly to Watch Later, Subscriptions, Budget History, and YouTube History
- add local search and shuffle controls to the Watch Later page
- block Shorts by default while still offering a budget prompt when a Short is opened
- provide a local extension history page at `src/history.html`
- lock the daily video limit with a local PIN for 1 hour, 4 hours, 24 hours, or 7 days
- keep extension controls on, block today's budget reset, and remove over-limit adds while the local lock is active

## Load Locally

1. Open `chrome://extensions`.
2. Enable Developer Mode.
3. Choose "Load unpacked".
4. Select this folder: `/Users/luischavesrodriguez/Projects/hobby/youtube-budget`.

## Notes

The extension does not read your full YouTube Watch Later playlist in the background. Watch Later search and shuffle operate on videos currently loaded in the YouTube page, while the budget ledger remains local and explicit.

Category and hashtag stats depend on what YouTube exposes on the watch page. Hashtags are captured opportunistically from visible hashtag links and titles; categories are not inferred when YouTube does not expose them.

The limit lock is a friction tool, not a security boundary. The PIN is hashed before it is stored, but all settings are still local Chrome extension storage that a determined browser user can edit. Browser extension managers can also disable or remove the extension; Chrome extensions cannot fully prevent that.

There is no universal recommended number of YouTube videos for every adult. Useful reference points are the AAP Family Media Plan, CDC data on teen screen time, and Mayo Clinic guidance on the health benefits of cutting back screen time.
