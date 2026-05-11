"use strict";

const STORAGE_KEYS = {
    settings: "ytBudgetSettings",
    ledger: "ytBudgetLedger",
};

const DEFAULT_SETTINGS = {
    enabled: true,
    dailyLimit: 10,
    blockHome: true,
    blockShorts: true,
    limitLock: null,
};

const LEDGER_LOCK_NAME = "yt-budget-ledger";
const MAX_LEDGER_ENTRIES = 1000;

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === "close-current-tab") {
        if (sender.tab && typeof sender.tab.id === "number") {
            chrome.tabs.remove(sender.tab.id);
        }
        return;
    }

    if (message.type === "add-media-to-ledger") {
        runLedgerOperation(() => addMediaToLedger(message))
            .then((added) => sendResponse({ ok: true, added }))
            .catch((error) => sendResponse({ ok: false, error: String(error) }));
        return true;
    }

    if (message.type === "update-todays-entry") {
        runLedgerOperation(() => updateTodaysEntry(message))
            .then(() => sendResponse({ ok: true }))
            .catch((error) => sendResponse({ ok: false, error: String(error) }));
        return true;
    }

    if (message.type === "clear-today-ledger") {
        runLedgerOperation(() => clearTodayLedger(message.budgetDate))
            .then((cleared) => sendResponse({ ok: true, cleared }))
            .catch((error) => sendResponse({ ok: false, error: String(error) }));
        return true;
    }
});

function runLedgerOperation(operation) {
    if (navigator.locks?.request) {
        return navigator.locks.request(LEDGER_LOCK_NAME, operation);
    }

    return operation();
}

async function addMediaToLedger(message) {
    const media = message.media || {};
    const pageUpdates = message.pageUpdates || {};
    if (typeof media.videoId !== "string" || typeof media.type !== "string") {
        return false;
    }

    const settings = await getSettings();
    const ledger = await getLedger();
    const budgetDate = todayKey();
    const todayEntries = ledger.filter((entry) => entry.budgetDate === budgetDate);

    if (
        ledger.some(
            (entry) => entry.videoId === media.videoId && entry.budgetDate === budgetDate,
        )
    ) {
        return true;
    }

    if (isLimitLocked(settings) && todayEntries.length >= settings.dailyLimit) {
        return false;
    }

    const entry = {
        id: `${budgetDate}-${media.videoId}`,
        videoId: media.videoId,
        mediaType: pageUpdates.mediaType === "short" ? "short" : "video",
        title:
            typeof pageUpdates.title === "string"
                ? pageUpdates.title
                : "Untitled YouTube video",
        url:
            typeof pageUpdates.url === "string"
                ? pageUpdates.url
                : getMediaUrl(media),
        thumbnailUrl:
            typeof pageUpdates.thumbnailUrl === "string"
                ? pageUpdates.thumbnailUrl
                : getThumbnailUrl(media.videoId),
        budgetDate,
        addedAt: new Date().toISOString(),
        completedAt: null,
        durationSeconds: null,
        watchedSeconds: 0,
        watchTimeTracked: true,
        lastWatchedAt: null,
        hashtags: Array.isArray(pageUpdates.hashtags) ? pageUpdates.hashtags : [],
    };

    await setLedger([...ledger, entry]);
    return true;
}

async function updateTodaysEntry(message) {
    if (
        typeof message.videoId !== "string" ||
        typeof message.budgetDate !== "string" ||
        !message.updates ||
        typeof message.updates !== "object"
    ) {
        return;
    }

    const ledger = await getLedger();
    await setLedger(
        ledger.map((entry) => {
            if (
                entry.videoId !== message.videoId ||
                entry.budgetDate !== message.budgetDate
            ) {
                return entry;
            }

            const { watchedSecondsDelta, ...entryUpdates } = message.updates;
            const updatedEntry = {
                ...entry,
                ...entryUpdates,
            };

            const delta = Number(watchedSecondsDelta);
            if (Number.isFinite(delta) && delta > 0) {
                updatedEntry.watchedSeconds =
                    Math.max(0, Number(entry.watchedSeconds) || 0) + delta;
                updatedEntry.watchTimeTracked = true;
            }

            return updatedEntry;
        }),
    );
}

async function clearTodayLedger(budgetDate) {
    if (isLimitLocked(await getSettings())) {
        return false;
    }

    const ledger = await getLedger();
    await setLedger(ledger.filter((entry) => entry.budgetDate !== budgetDate));
    return true;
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
        blockShorts:
            typeof source.blockShorts === "boolean"
                ? source.blockShorts
                : DEFAULT_SETTINGS.blockShorts,
        limitLock: normalizeLimitLock(source.limitLock),
    };
}

function sanitizeDailyLimit(value) {
    const numberValue = Number.parseInt(value, 10);
    if (!Number.isFinite(numberValue) || numberValue < 1) {
        return DEFAULT_SETTINGS.dailyLimit;
    }

    return Math.min(numberValue, 100);
}

function normalizeLimitLock(value) {
    if (!value || typeof value !== "object") {
        return DEFAULT_SETTINGS.limitLock;
    }

    if (
        typeof value.salt !== "string" ||
        typeof value.pinHash !== "string" ||
        typeof value.lockedUntil !== "string"
    ) {
        return DEFAULT_SETTINGS.limitLock;
    }

    return {
        salt: value.salt,
        pinHash: value.pinHash,
        lockedUntil: value.lockedUntil,
        createdAt:
            typeof value.createdAt === "string"
                ? value.createdAt
                : new Date().toISOString(),
    };
}

function isLimitLocked(settings) {
    const lockedUntil = Date.parse(settings.limitLock?.lockedUntil);
    return Number.isFinite(lockedUntil) && lockedUntil > Date.now();
}

function normalizeLedger(value) {
    if (!Array.isArray(value)) {
        return [];
    }

    return value
        .filter(
            (entry) =>
                entry &&
                typeof entry.videoId === "string" &&
                typeof entry.budgetDate === "string",
        )
        .map((entry) => ({
            ...entry,
            mediaType: entry.mediaType === "short" ? "short" : "video",
            title: typeof entry.title === "string" ? entry.title : "Untitled YouTube video",
            url:
                typeof entry.url === "string"
                    ? entry.url
                    : `https://www.youtube.com/watch?v=${encodeURIComponent(entry.videoId)}`,
            thumbnailUrl:
                typeof entry.thumbnailUrl === "string"
                    ? entry.thumbnailUrl
                    : getThumbnailUrl(entry.videoId),
            watchedSeconds: Number.isFinite(Number(entry.watchedSeconds))
                ? Math.max(0, Number(entry.watchedSeconds))
                : 0,
            watchTimeTracked: entry.watchTimeTracked === true,
            hashtags: Array.isArray(entry.hashtags) ? entry.hashtags : [],
        }));
}

function getMediaUrl(media) {
    if (media.type === "short") {
        return `https://www.youtube.com/shorts/${encodeURIComponent(media.videoId)}`;
    }

    return `https://www.youtube.com/watch?v=${encodeURIComponent(media.videoId)}`;
}

function getThumbnailUrl(videoId) {
    return `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/mqdefault.jpg`;
}

function todayKey() {
    const date = new Date();
    return [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0"),
    ].join("-");
}
