# YouTube Daily Budget

A greenfield Chrome MV3 extension for making YouTube more deliberate:

- set a local daily video limit
- prompt before each new YouTube watch-page video is added to today's budget
- close the tab when the video is rejected
- mark accepted videos as finished when playback reaches the end
- keep a local ledger of budgeted and completed videos
- cover the YouTube home recommendation feed with a search-first page
- link directly to Watch Later, YouTube History, Subscriptions, and Playlists

## Load Locally

1. Open `chrome://extensions`.
2. Enable Developer Mode.
3. Choose "Load unpacked".
4. Select this folder: `/Users/luischavesrodriguez/Projects/hobby/youtube-budget`.

## Notes

The extension does not read your full YouTube Watch Later playlist yet. Chrome extensions can link to Watch Later easily, but counting that playlist reliably needs either a YouTube page scrape while you are on the playlist or an authenticated YouTube Data API flow. The first MVP keeps the tracker local and explicit.
