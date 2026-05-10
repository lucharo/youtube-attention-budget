# Spec 000: Original Product Prompt

Captured: 2026-05-09

## Original Prompt

I wanted to build a Chrome extension that lets me limit the number of videos I watch on YouTube per day. It lets me set a video limit, and every time I open a new video, it asks, "Are you sure you want to add this video? Do you want to add this video to today's budget?"

I can say yes. If I say no, it closes the tab. If I say yes, it adds it, and when I finish watching, it adds it to a tab and keeps a local tracker of everything I've watched. It also links to history.

Whenever you go to the home recommendation page, it says something like, "You have N videos in your watch later. Are you sure you want to add more, or do you want to try to go through it?" Maybe we can brainstorm a way to surface some of these videos, or a way to filter them out and recommend, "Hey, you might feel like watching this, this, or this."

I also think there might be somewhere in my GitHub (or probably in a local clone) a fork of a Chrome extension that simplified the YouTube home page to be more like Google, where you have to proactively look for something and it shows you the watch later. It never lets you go to the home recommendations page, which I think is quite good because it forces you to look for something if you want to see recommendations. If not, you have to go through your hand-curated version.

What do you think about all of this? Let's build it.

## Intent

Build a Chrome extension that makes YouTube viewing deliberate:

- Set a daily video budget.
- Ask before each new video is counted.
- Close the tab if the user declines.
- Track accepted and completed videos locally.
- Link out to YouTube History.
- Replace or intercept the YouTube home recommendation page.
- Encourage working through Watch Later or other hand-curated queues before adding more videos.

## Open Product Questions

- Whether Watch Later should be read by scraping the Watch Later page or through the YouTube Data API.
- Whether over-budget videos should be blockable entirely or allowed with explicit friction.
- Whether recommendations should come from local watch history, Watch Later, subscriptions, or a manually curated queue.
