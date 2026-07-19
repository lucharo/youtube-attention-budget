"use strict";

if (!globalThis.AttentionBudgetDomain && typeof importScripts === "function") {
    importScripts(chrome.runtime.getURL("src/domain.js"));
}

const {
    appendWatchEvent,
    clearActiveBudgetWindow,
    STORAGE_KEYS,
    findExemptVideo,
    getBudgetUsage,
    getBudgetWindowEntries,
    getThumbnailUrl,
    isLimitLocked,
    isWeakeningSettingsChange,
    normalizeLedger,
    normalizeSettings,
    pruneLedgerWatchEvents,
    setActiveEntriesBudgetExempt,
} = globalThis.AttentionBudgetDomain;

const LEDGER_LOCK_NAME = "attention-budget-storage";
const MAX_LEDGER_ENTRIES = 2000;

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === "close-current-tab") {
        if (sender.tab && typeof sender.tab.id === "number") {
            chrome.tabs.remove(sender.tab.id);
        }
        return;
    }

    const operation = getMessageOperation(message);
    if (!operation) {
        return;
    }

    runStorageOperation(operation)
        .then((result) => sendResponse({ ok: true, ...result }))
        .catch((error) => sendResponse({ ok: false, error: String(error) }));
    return true;
});

function getMessageOperation(message) {
    const operations = {
        "add-media-to-ledger": () => addMediaToLedger(message),
        "update-entry": () => updateEntry(message),
        "clear-active-window": () => clearActiveWindow(message),
        "enable-strict-mode": () => enableStrictMode(message),
        "disable-strict-mode": () => disableStrictMode(message),
        "save-settings": () => saveSettings(message),
        "add-exempt-video": () => addExemptVideo(message),
        "remove-exempt-video": () => removeExemptVideo(message),
        "verify-pin": () => verifyPinMessage(message),
    };

    return operations[message.type] || null;
}

function runStorageOperation(operation) {
    if (globalThis.navigator?.locks?.request) {
        return navigator.locks.request(LEDGER_LOCK_NAME, operation);
    }

    return operation();
}

async function addMediaToLedger(message) {
    const media = normalizeMedia(message.media);
    if (!media) {
        return { added: false, reason: "invalid-media" };
    }

    const settings = await getSettings();
    if (findExemptVideo(settings, media.videoId)) {
        return { added: false, exempt: true };
    }

    const ledger = await getLedger();
    const requestId =
        typeof message.requestId === "string" && message.requestId.trim()
            ? message.requestId.trim()
            : null;
    const retriedEntry = requestId
        ? ledger.find((entry) => entry.admissionRequestId === requestId)
        : null;
    if (retriedEntry) {
        return {
            added: true,
            reused: true,
            entryId: retriedEntry.id,
            addedAt: retriedEntry.addedAt,
            usage: getBudgetUsage(settings, ledger),
        };
    }
    const activeEntries = getBudgetWindowEntries(ledger);
    const existingEntry = activeEntries.find(
        (entry) => entry.videoId === media.videoId,
    );
    const shortBlocked = media.type === "short" && settings.blockShorts;
    if (
        existingEntry &&
        settings.rewatchPolicy === "once-per-window" &&
        !shortBlocked
    ) {
        return {
            added: true,
            reused: true,
            entryId: existingEntry.id,
            addedAt: existingEntry.addedAt,
            usage: getBudgetUsage(settings, ledger),
        };
    }

    const usage = getBudgetUsage(settings, ledger);
    if (usage.exhausted || shortBlocked) {
        const authorization = await authorizeOverride(settings, message);
        if (!authorization.accepted) {
            return {
                added: false,
                reason: authorization.reason,
                usage,
            };
        }
    }

    if (existingEntry && settings.rewatchPolicy === "once-per-window") {
        return {
            added: true,
            reused: true,
            entryId: existingEntry.id,
            addedAt: existingEntry.addedAt,
            usage: getBudgetUsage(settings, ledger),
        };
    }

    const page = message.pageUpdates || {};
    const addedAt = new Date().toISOString();
    const entry = {
        id: createEntryId(media.videoId),
        videoId: media.videoId,
        mediaType: media.type,
        title:
            typeof page.title === "string" && page.title.trim()
                ? page.title.trim()
                : "Untitled YouTube video",
        url:
            typeof page.url === "string" && page.url.trim()
                ? page.url.trim()
                : getMediaUrl(media),
        thumbnailUrl:
            typeof page.thumbnailUrl === "string" && page.thumbnailUrl.trim()
                ? page.thumbnailUrl.trim()
                : getThumbnailUrl(media.videoId),
        budgetDate: todayKey(),
        addedAt,
        completedAt: null,
        durationSeconds: null,
        watchedSeconds: 0,
        watchTimeTracked: false,
        lastWatchedAt: null,
        hashtags: Array.isArray(page.hashtags) ? page.hashtags : [],
        ...(requestId ? { admissionRequestId: requestId } : {}),
    };

    const nextLedger = [...ledger, entry];
    await setLedger(nextLedger);
    return {
        added: true,
        reused: false,
        entryId: entry.id,
        addedAt: entry.addedAt,
        usage: getBudgetUsage(settings, nextLedger),
    };
}

async function updateEntry(message) {
    if (
        typeof message.entryId !== "string" ||
        !message.updates ||
        typeof message.updates !== "object"
    ) {
        return { updated: false, reason: "invalid-update" };
    }

    const ledger = await getLedger();
    let updated = false;
    const nextLedger = ledger.map((entry) => {
        if (entry.id !== message.entryId) {
            return entry;
        }

        updated = true;
        const { watchedSecondsDelta, ...entryUpdates } = message.updates;
        const nextEntry = { ...entry, ...entryUpdates };
        const delta = Number(watchedSecondsDelta);
        if (Number.isFinite(delta) && delta > 0) {
            const recordedAt = Number.isFinite(Date.parse(entryUpdates.lastWatchedAt))
                ? entryUpdates.lastWatchedAt
                : new Date().toISOString();
            nextEntry.watchedSeconds =
                Math.max(0, Number(entry.watchedSeconds) || 0) + delta;
            nextEntry.watchEvents = appendWatchEvent(
                entry.watchEvents,
                recordedAt,
                delta,
                Date.parse(recordedAt),
            );
            nextEntry.watchTimeTracked = true;
        }
        return nextEntry;
    });

    const settings = await getSettings();
    if (updated) {
        await setLedger(nextLedger);
    }

    return {
        updated,
        reason: updated ? null : "entry-not-found",
        usage: getBudgetUsage(settings, nextLedger),
    };
}

async function clearActiveWindow(message) {
    const settings = await getSettings();
    const authorization = await authorizeWeakeningAction(settings, message.pin);
    if (!authorization.accepted) {
        return { cleared: false, reason: authorization.reason };
    }

    const ledger = await getLedger();
    await setLedger(clearActiveBudgetWindow(ledger));
    return { cleared: true };
}

async function enableStrictMode(message) {
    const requestedSettings = normalizeSettings(message.settings);
    if (!isLimitLocked(requestedSettings)) {
        return { saved: false, reason: "invalid-lock" };
    }

    const currentSettings = await getSettings();
    if (isLimitLocked(currentSettings)) {
        return { saved: false, reason: "already-active" };
    }

    const nextSettings = normalizeSettings({
        ...currentSettings,
        ...requestedSettings,
        exemptVideos: currentSettings.exemptVideos,
        limitLock: requestedSettings.limitLock,
    });
    await setSettings(nextSettings);
    return { saved: true, settings: nextSettings };
}

async function disableStrictMode(message) {
    const currentSettings = await getSettings();
    if (!isLimitLocked(currentSettings)) {
        const nextSettings = { ...currentSettings, limitLock: null };
        await setSettings(nextSettings);
        return { saved: true, settings: nextSettings };
    }

    if (!(await verifyPin(String(message.pin || ""), currentSettings.limitLock))) {
        return { saved: false, reason: "invalid-pin", settings: currentSettings };
    }

    const nextSettings = { ...currentSettings, limitLock: null };
    await setSettings(nextSettings);
    return { saved: true, settings: nextSettings };
}

async function saveSettings(message) {
    const currentSettings = await getSettings();
    const updates =
        message.updates && typeof message.updates === "object"
            ? message.updates
            : {};
    const nextSettings = normalizeSettings({
        ...currentSettings,
        ...updates,
        exemptVideos: currentSettings.exemptVideos,
        limitLock: currentSettings.limitLock,
    });

    if (
        isLimitLocked(currentSettings) &&
        isWeakeningSettingsChange(currentSettings, nextSettings)
    ) {
        if (!message.pin) {
            return {
                saved: false,
                reason: "pin-required",
                settings: currentSettings,
            };
        }
        if (!(await verifyPin(String(message.pin), currentSettings.limitLock))) {
            return {
                saved: false,
                reason: "invalid-pin",
                settings: currentSettings,
            };
        }
    }

    await setSettings(nextSettings);
    return { saved: true, settings: nextSettings };
}

async function addExemptVideo(message) {
    const video = normalizeExemptVideo(message.video);
    if (!video) {
        return { saved: false, reason: "invalid-video" };
    }

    const settings = await getSettings();
    if (findExemptVideo(settings, video.videoId)) {
        return { saved: true, settings };
    }

    const authorization = await authorizeWeakeningAction(settings, message.pin);
    if (!authorization.accepted) {
        return { saved: false, reason: authorization.reason, settings };
    }

    const nextSettings = normalizeSettings({
        ...settings,
        exemptVideos: [...settings.exemptVideos, video],
    });
    const ledger = await getLedger();
    await setSettingsAndLedger(
        nextSettings,
        setActiveEntriesBudgetExempt(ledger, video.videoId, true),
    );
    return { saved: true, settings: nextSettings };
}

async function removeExemptVideo(message) {
    if (typeof message.videoId !== "string") {
        return { saved: false, reason: "invalid-video" };
    }

    const settings = await getSettings();
    const nextSettings = normalizeSettings({
        ...settings,
        exemptVideos: settings.exemptVideos.filter(
            (video) => video.videoId !== message.videoId,
        ),
    });
    const ledger = await getLedger();
    await setSettingsAndLedger(
        nextSettings,
        setActiveEntriesBudgetExempt(ledger, message.videoId, false),
    );
    return { saved: true, settings: nextSettings };
}

async function verifyPinMessage(message) {
    const settings = await getSettings();
    if (!isLimitLocked(settings)) {
        return { accepted: true };
    }

    return {
        accepted: await verifyPin(String(message.pin || ""), settings.limitLock),
    };
}

async function authorizeOverride(settings, message) {
    if (!message.allowOverBudget) {
        return { accepted: false, reason: "budget-reached" };
    }

    return authorizeWeakeningAction(settings, message.pin);
}

async function authorizeWeakeningAction(settings, pin) {
    if (!isLimitLocked(settings)) {
        return { accepted: true };
    }

    if (!pin) {
        return { accepted: false, reason: "pin-required" };
    }

    if (!(await verifyPin(String(pin), settings.limitLock))) {
        return { accepted: false, reason: "invalid-pin" };
    }

    return { accepted: true };
}

async function getSettings() {
    const data = await storageGet(STORAGE_KEYS.settings);
    return normalizeSettings(data[STORAGE_KEYS.settings]);
}

async function setSettings(settings) {
    await storageSet({ [STORAGE_KEYS.settings]: normalizeSettings(settings) });
}

async function getLedger() {
    const data = await storageGet(STORAGE_KEYS.ledger);
    return normalizeLedger(data[STORAGE_KEYS.ledger]);
}

function setLedger(ledger) {
    return storageSet({
        [STORAGE_KEYS.ledger]: pruneLedgerWatchEvents(ledger).slice(
            -MAX_LEDGER_ENTRIES,
        ),
    });
}

function setSettingsAndLedger(settings, ledger) {
    return storageSet({
        [STORAGE_KEYS.settings]: normalizeSettings(settings),
        [STORAGE_KEYS.ledger]: pruneLedgerWatchEvents(ledger).slice(
            -MAX_LEDGER_ENTRIES,
        ),
    });
}

function storageGet(keys) {
    return new Promise((resolve, reject) => {
        chrome.storage.local.get(keys, (value) => {
            const error = chrome.runtime.lastError;
            if (error) {
                reject(new Error(error.message));
                return;
            }
            resolve(value);
        });
    });
}

function storageSet(values) {
    return new Promise((resolve, reject) => {
        chrome.storage.local.set(values, () => {
            const error = chrome.runtime.lastError;
            if (error) {
                reject(new Error(error.message));
                return;
            }
            resolve();
        });
    });
}

async function verifyPin(pin, limitLock) {
    if (!pin || !limitLock) {
        return false;
    }

    const pinHash = await hashPin(pin, limitLock.salt);
    return pinHash === limitLock.pinHash;
}

async function hashPin(pin, salt) {
    const encoded = new TextEncoder().encode(`${salt}:${pin}`);
    const digest = await crypto.subtle.digest("SHA-256", encoded);
    return [...new Uint8Array(digest)]
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("");
}

function normalizeMedia(value) {
    if (!value || typeof value.videoId !== "string") {
        return null;
    }

    const videoId = value.videoId.trim();
    if (!videoId) {
        return null;
    }

    return {
        videoId,
        type: value.type === "short" ? "short" : "video",
    };
}

function normalizeExemptVideo(value) {
    if (!value || typeof value.videoId !== "string" || !value.videoId.trim()) {
        return null;
    }

    const videoId = value.videoId.trim();
    return {
        videoId,
        title:
            typeof value.title === "string" && value.title.trim()
                ? value.title.trim()
                : "Exempt YouTube video",
        url:
            typeof value.url === "string" && value.url.trim()
                ? value.url.trim()
                : `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
        addedAt: new Date().toISOString(),
    };
}

function createEntryId(videoId) {
    const uniquePart =
        typeof crypto.randomUUID === "function"
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    return `${uniquePart}-${videoId}`;
}

function getMediaUrl(media) {
    return media.type === "short"
        ? `https://www.youtube.com/shorts/${encodeURIComponent(media.videoId)}`
        : `https://www.youtube.com/watch?v=${encodeURIComponent(media.videoId)}`;
}

function todayKey() {
    const date = new Date();
    return [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0"),
    ].join("-");
}
