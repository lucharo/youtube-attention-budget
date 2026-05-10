"use strict";

const STORAGE_KEYS = {
    settings: "ytBudgetSettings",
    ledger: "ytBudgetLedger",
};

const DEFAULT_SETTINGS = {
    enabled: true,
    dailyLimit: 10,
    blockHome: true,
};

const MAX_LEDGER_ENTRIES = 1000;
const ROUTE_CHECK_MS = 400;

let currentUrl = window.location.href;
let currentVideoId = null;
let routeTimer = null;
let activeVideoTracker = null;
let pendingPrompt = null;

boot();

async function boot() {
    installRouteWatcher();
    installStorageWatcher();

    const settings = await getSettings();
    document.documentElement.classList.toggle("yt-budget-enabled", settings.enabled);

    if (!settings.enabled) {
        await handleRoute();
        return;
    }

    await handleRoute();
}

function installStorageWatcher() {
    chrome.storage.onChanged.addListener(async (changes, areaName) => {
        if (areaName !== "local" || !changes[STORAGE_KEYS.settings]) {
            return;
        }

        const settings = normalizeSettings(changes[STORAGE_KEYS.settings].newValue);
        document.documentElement.classList.toggle(
            "yt-budget-enabled",
            settings.enabled,
        );

        await handleRoute();
    });
}

function installRouteWatcher() {
    if (routeTimer) {
        window.clearInterval(routeTimer);
    }

    routeTimer = window.setInterval(async () => {
        if (window.location.href === currentUrl) {
            return;
        }

        currentUrl = window.location.href;
        await handleRoute();
    }, ROUTE_CHECK_MS);
}

async function handleRoute() {
    const settings = await getSettings();

    if (!settings.enabled) {
        removeHomeGate();
        removePrompt();
        return;
    }

    if (isHomePage() && settings.blockHome) {
        currentVideoId = null;
        await renderHomeGate(settings);
        return;
    }

    removeHomeGate();

    if (isWatchPage()) {
        await handleWatchPage(settings);
        return;
    }

    currentVideoId = null;
}

async function handleWatchPage(settings) {
    const videoId = getCurrentVideoId();

    if (!videoId || videoId === currentVideoId) {
        return;
    }

    currentVideoId = videoId;

    const ledger = await getLedger();
    const todayEntries = getTodayEntries(ledger);
    const existingEntry = findTodaysEntry(ledger, videoId);

    if (existingEntry) {
        await updateTodaysEntry(videoId, {
            title: getVideoTitle(),
            url: getWatchUrl(videoId),
            thumbnailUrl: getThumbnailUrl(videoId),
        });
        trackVideoCompletion(videoId);
        return;
    }

    pauseCurrentVideo();

    const accepted = await showVideoPrompt({
        title: getVideoTitle(),
        used: todayEntries.length,
        limit: settings.dailyLimit,
    });

    if (!accepted) {
        chrome.runtime.sendMessage({ type: "close-current-tab" });
        return;
    }

    await addVideoToLedger(videoId);
    trackVideoCompletion(videoId);
}

async function renderHomeGate(settings) {
    document.documentElement.classList.add("yt-budget-home-gated");

    const ledger = await getLedger();
    const todayEntries = getTodayEntries(ledger);
    const completedToday = todayEntries.filter((entry) => entry.completedAt);
    const openToday = todayEntries.filter((entry) => !entry.completedAt);
    const remaining = Math.max(settings.dailyLimit - todayEntries.length, 0);
    const suggestions = openToday.length
        ? openToday.slice(-3).reverse()
        : ledger
              .filter((entry) => entry.completedAt)
              .slice(-3)
              .reverse();

    let gate = document.querySelector(".yt-budget-home-gate");
    if (!gate) {
        gate = document.createElement("section");
        gate.className = "yt-budget-home-gate";
        gate.setAttribute("aria-label", "YouTube daily budget");
        document.body.appendChild(gate);
    }

    gate.innerHTML = `
        <div class="yt-budget-shell">
            <p class="yt-budget-kicker">Recommendations paused - ${formatToday()}</p>
            <h1>${remaining > 0 ? `${remaining} deliberate video${remaining === 1 ? "" : "s"} left today` : "Today's video budget is full"}</h1>
            <p class="yt-budget-subcopy">
                YouTube home is covered so you choose what to watch on purpose.
                ${todayEntries.length} of ${settings.dailyLimit} videos added, ${completedToday.length} finished.
            </p>

            <form class="yt-budget-search">
                <input type="search" name="query" placeholder="Search for the video you came here to watch" autocomplete="off" autofocus />
                <button type="submit">Search intentionally</button>
            </form>

            <nav class="yt-budget-links" aria-label="YouTube library links">
                <a href="https://www.youtube.com/playlist?list=WL">Work through Watch Later</a>
                <a href="https://www.youtube.com/feed/history">Review History</a>
                <a href="https://www.youtube.com/feed/subscriptions">Subscriptions</a>
                <a href="https://www.youtube.com/feed/library">Your Library</a>
            </nav>

            ${renderSuggestions(suggestions)}
        </div>
    `;

    gate.querySelector(".yt-budget-search").addEventListener("submit", (event) => {
        event.preventDefault();
        const query = new FormData(event.currentTarget).get("query").trim();
        if (!query) {
            return;
        }

        window.location.assign(
            `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`,
        );
    });
}

function renderSuggestions(entries) {
    if (!entries.length) {
        return `
            <div class="yt-budget-empty">
                Start from search, subscriptions, or Watch Later. The recommendation feed stays covered until you pick a path.
            </div>
        `;
    }

    return `
        <div class="yt-budget-queue" aria-label="Budget queue">
            <p class="yt-budget-queue-title">Pick up something already in your budget</p>
            <div class="yt-budget-suggestions">
                ${entries
                    .map(
                        (entry) => `
                            <a class="yt-budget-suggestion" href="${escapeAttribute(entry.url)}">
                                <img src="${escapeAttribute(entry.thumbnailUrl)}" alt="" />
                                <span>${escapeHtml(entry.title)}</span>
                            </a>
                        `,
                    )
                    .join("")}
            </div>
        </div>
    `;
}

function removeHomeGate() {
    document.documentElement.classList.remove("yt-budget-home-gated");
    document.querySelector(".yt-budget-home-gate")?.remove();
}

async function addVideoToLedger(videoId) {
    const ledger = await getLedger();

    if (findTodaysEntry(ledger, videoId)) {
        return;
    }

    const entry = {
        id: `${todayKey()}-${videoId}`,
        videoId,
        title: getVideoTitle(),
        url: getWatchUrl(videoId),
        thumbnailUrl: getThumbnailUrl(videoId),
        budgetDate: todayKey(),
        addedAt: new Date().toISOString(),
        completedAt: null,
        durationSeconds: null,
    };

    await setLedger([...ledger, entry]);
}

async function updateTodaysEntry(videoId, updates) {
    const ledger = await getLedger();
    const updatedLedger = ledger.map((entry) => {
        if (entry.videoId !== videoId || entry.budgetDate !== todayKey()) {
            return entry;
        }

        return {
            ...entry,
            ...updates,
        };
    });

    await setLedger(updatedLedger);
}

function trackVideoCompletion(videoId) {
    if (activeVideoTracker) {
        activeVideoTracker.detach();
        activeVideoTracker = null;
    }

    const attach = () => {
        const video = document.querySelector("video");
        if (!video) {
            window.setTimeout(attach, 500);
            return;
        }

        let completed = false;
        const markComplete = async () => {
            if (completed) {
                return;
            }

            completed = true;
            await updateTodaysEntry(videoId, {
                title: getVideoTitle(),
                url: getWatchUrl(videoId),
                thumbnailUrl: getThumbnailUrl(videoId),
                completedAt: new Date().toISOString(),
                durationSeconds: Number.isFinite(video.duration)
                    ? Math.round(video.duration)
                    : null,
            });
        };
        const onTimeUpdate = () => {
            if (
                Number.isFinite(video.duration) &&
                video.duration > 0 &&
                video.currentTime / video.duration >= 0.95
            ) {
                markComplete();
            }
        };

        video.addEventListener("ended", markComplete);
        video.addEventListener("timeupdate", onTimeUpdate);

        activeVideoTracker = {
            detach() {
                video.removeEventListener("ended", markComplete);
                video.removeEventListener("timeupdate", onTimeUpdate);
            },
        };
    };

    attach();
}

function showVideoPrompt({ title, used, limit }) {
    return new Promise((resolve) => {
        removePrompt();

        const isOverLimit = used >= limit;
        const nextCount = used + 1;
        pendingPrompt = document.createElement("div");
        pendingPrompt.className = "yt-budget-prompt-backdrop";
        pendingPrompt.innerHTML = `
            <section class="yt-budget-prompt" role="dialog" aria-modal="true" aria-labelledby="yt-budget-prompt-title">
                <p class="yt-budget-kicker">Daily video budget</p>
                <h2 id="yt-budget-prompt-title">${isOverLimit ? "Today's budget is already full" : "Add this video to today's budget?"}</h2>
                <p class="yt-budget-video-title">${escapeHtml(title)}</p>
                <p class="yt-budget-meter">
                    ${isOverLimit ? `${used} of ${limit} videos already added. Continuing makes this an intentional over-budget watch.` : `This will be video ${nextCount} of ${limit} today.`}
                    If not, close the tab and keep the budget untouched.
                </p>
                <div class="yt-budget-prompt-actions">
                    <button type="button" class="yt-budget-close-tab">Close tab</button>
                    <button type="button" class="yt-budget-add-video">${isOverLimit ? "Add over limit" : "Add to budget"}</button>
                </div>
            </section>
        `;

        const finish = (accepted) => {
            document.removeEventListener("keydown", onKeyDown);
            removePrompt();
            resolve(accepted);
        };
        const onKeyDown = (event) => {
            if (event.key === "Escape") {
                finish(false);
            }
        };

        pendingPrompt
            .querySelector(".yt-budget-close-tab")
            .addEventListener("click", () => finish(false));
        pendingPrompt
            .querySelector(".yt-budget-add-video")
            .addEventListener("click", () => finish(true));

        document.addEventListener("keydown", onKeyDown);
        document.body.appendChild(pendingPrompt);
        pendingPrompt.querySelector(".yt-budget-add-video").focus();
    });
}

function removePrompt() {
    pendingPrompt?.remove();
    pendingPrompt = null;
}

function pauseCurrentVideo() {
    document.querySelector("video")?.pause();
}

function isHomePage() {
    return window.location.pathname === "/";
}

function isWatchPage() {
    return window.location.pathname === "/watch";
}

function getCurrentVideoId() {
    return new URLSearchParams(window.location.search).get("v");
}

function getVideoTitle() {
    const title = document.title
        .replace(/^\(\d+\)\s*/, "")
        .replace(/\s+-\s+YouTube$/, "")
        .trim();

    return title || "Untitled YouTube video";
}

function getWatchUrl(videoId) {
    return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
}

function getThumbnailUrl(videoId) {
    return `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/mqdefault.jpg`;
}

async function getSettings() {
    const data = await storageGet(STORAGE_KEYS.settings);
    return normalizeSettings(data[STORAGE_KEYS.settings]);
}

async function getLedger() {
    const data = await storageGet(STORAGE_KEYS.ledger);
    return normalizeLedger(data[STORAGE_KEYS.ledger]);
}

function setLedger(ledger) {
    return storageSet({
        [STORAGE_KEYS.ledger]: normalizeLedger(ledger).slice(-MAX_LEDGER_ENTRIES),
    });
}

function storageGet(keys) {
    return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
}

function storageSet(values) {
    return new Promise((resolve) => chrome.storage.local.set(values, resolve));
}

function normalizeSettings(value) {
    const source = value && typeof value === "object" ? value : {};

    return {
        enabled:
            typeof source.enabled === "boolean"
                ? source.enabled
                : DEFAULT_SETTINGS.enabled,
        dailyLimit: sanitizeDailyLimit(source.dailyLimit),
        blockHome:
            typeof source.blockHome === "boolean"
                ? source.blockHome
                : DEFAULT_SETTINGS.blockHome,
    };
}

function sanitizeDailyLimit(value) {
    const numberValue = Number.parseInt(value, 10);
    if (!Number.isFinite(numberValue) || numberValue < 1) {
        return DEFAULT_SETTINGS.dailyLimit;
    }

    return Math.min(numberValue, 100);
}

function normalizeLedger(value) {
    if (!Array.isArray(value)) {
        return [];
    }

    return value.filter(
        (entry) =>
            entry &&
            typeof entry.videoId === "string" &&
            typeof entry.budgetDate === "string",
    );
}

function getTodayEntries(ledger) {
    return ledger.filter((entry) => entry.budgetDate === todayKey());
}

function findTodaysEntry(ledger, videoId) {
    return ledger.find(
        (entry) => entry.videoId === videoId && entry.budgetDate === todayKey(),
    );
}

function todayKey() {
    const date = new Date();
    return [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0"),
    ].join("-");
}

function formatToday() {
    return new Intl.DateTimeFormat(undefined, {
        weekday: "long",
        month: "short",
        day: "numeric",
    }).format(new Date());
}

function escapeHtml(value) {
    return String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

function escapeAttribute(value) {
    return escapeHtml(value);
}
