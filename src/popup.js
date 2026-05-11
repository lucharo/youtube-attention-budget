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

const tabs = [...document.querySelectorAll(".tab")];
const panels = {
    today: document.getElementById("todayPanel"),
    history: document.getElementById("historyPanel"),
    settings: document.getElementById("settingsPanel"),
    about: document.getElementById("aboutPanel"),
};
const remainingCount = document.getElementById("remainingCount");
const summaryText = document.getElementById("summaryText");
const todayList = document.getElementById("todayList");
const historyList = document.getElementById("historyList");
const enabledToggle = document.getElementById("enabledToggle");
const blockHomeToggle = document.getElementById("blockHomeToggle");
const blockShortsToggle = document.getElementById("blockShortsToggle");
const dailyLimitInput = document.getElementById("dailyLimitInput");
const limitLockStatus = document.getElementById("limitLockStatus");
const limitLockForm = document.getElementById("limitLockForm");
const limitLockPinInput = document.getElementById("limitLockPinInput");
const limitLockDurationInput = document.getElementById("limitLockDurationInput");
const limitUnlockForm = document.getElementById("limitUnlockForm");
const limitUnlockPinInput = document.getElementById("limitUnlockPinInput");
const limitLockMessage = document.getElementById("limitLockMessage");
const clearTodayButton = document.getElementById("clearTodayButton");
const statsText = document.getElementById("statsText");
const budgetHistoryLink = document.getElementById("budgetHistoryLink");

init();

async function init() {
    tabs.forEach((tab) => {
        tab.addEventListener("click", () => setActiveTab(tab.dataset.tab));
    });

    enabledToggle.addEventListener("change", saveSettingsFromForm);
    blockHomeToggle.addEventListener("change", saveSettingsFromForm);
    blockShortsToggle.addEventListener("change", saveSettingsFromForm);
    dailyLimitInput.addEventListener("change", saveSettingsFromForm);
    limitLockForm.addEventListener("submit", lockDailyLimit);
    limitUnlockForm.addEventListener("submit", unlockDailyLimit);
    clearTodayButton.addEventListener("click", clearToday);
    budgetHistoryLink.href = chrome.runtime.getURL("src/history.html");

    await render();
}

async function render() {
    const settings = await getSettings();
    const ledger = await getLedger();
    const todayEntries = getTodayEntries(ledger);
    const remaining = Math.max(settings.dailyLimit - todayEntries.length, 0);
    const completedToday = todayEntries.filter((entry) => entry.completedAt);
    const weekEntries = ledger.filter((entry) => isWithinLastDays(entry, 7));
    const watchedTodaySeconds = sumWatchedSeconds(todayEntries);
    const watchedWeekSeconds = sumWatchedSeconds(weekEntries);
    const hashtags = new Set(weekEntries.flatMap((entry) => entry.hashtags || []));

    const locked = isLimitLocked(settings);
    enabledToggle.checked = locked || settings.enabled;
    blockHomeToggle.checked = locked || settings.blockHome;
    blockShortsToggle.checked = locked || settings.blockShorts;
    dailyLimitInput.value = settings.dailyLimit;
    renderLimitLock(settings);

    remainingCount.textContent = String(remaining);
    summaryText.textContent = `${todayEntries.length} of ${settings.dailyLimit} videos added today. ${completedToday.length} finished.`;
    statsText.textContent = `${formatDuration(watchedTodaySeconds)} watched from today's budget. ${weekEntries.length} videos and ${formatDuration(watchedWeekSeconds)} watched in the last 7 days${hashtags.size ? ` across ${hashtags.size} hashtags` : ""}.`;

    todayList.innerHTML = renderEntries(
        todayEntries.slice().reverse(),
        "No videos in today's budget yet. Open a video and choose Add to budget when it is worth today's attention.",
    );
    historyList.innerHTML = renderEntries(
        ledger.slice().reverse(),
        "Your local watch ledger is empty. Finished budget videos will show up here.",
    );
}

function setActiveTab(tabName) {
    tabs.forEach((tab) => tab.classList.toggle("active", tab.dataset.tab === tabName));
    Object.entries(panels).forEach(([name, panel]) => {
        panel.classList.toggle("active", name === tabName);
    });
}

function renderEntries(entries, emptyText) {
    if (!entries.length) {
        return `<div class="empty">${emptyText}</div>`;
    }

    return entries
        .map(
            (entry) => `
                <a class="video-item" href="${escapeAttribute(entry.url)}" target="_blank">
                    <img src="${escapeAttribute(entry.thumbnailUrl)}" alt="" />
                    <span>
                        <strong>${escapeHtml(entry.title)}</strong>
                        <span>${formatEntryMeta(entry)}</span>
                    </span>
                </a>
            `,
        )
        .join("");
}

function formatEntryMeta(entry) {
    const status = entry.completedAt ? "Finished" : "Budgeted";
    const date = new Date(entry.completedAt || entry.addedAt).toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
    });

    return `${status} ${date}`;
}

async function saveSettingsFromForm() {
    const currentSettings = await getSettings();
    const limitLocked = isLimitLocked(currentSettings);
    const settings = {
        enabled: limitLocked ? currentSettings.enabled : enabledToggle.checked,
        blockHome: limitLocked ? currentSettings.blockHome : blockHomeToggle.checked,
        blockShorts: limitLocked
            ? currentSettings.blockShorts
            : blockShortsToggle.checked,
        dailyLimit: limitLocked
            ? currentSettings.dailyLimit
            : sanitizeDailyLimit(dailyLimitInput.value),
        limitLock: currentSettings.limitLock,
    };

    await storageSet({ [STORAGE_KEYS.settings]: settings });
    if (limitLocked) {
        setLockMessage("Enter the PIN to unlock this daily limit before changing it.", "error");
    }
    await render();
}

async function lockDailyLimit(event) {
    event.preventDefault();

    const pin = limitLockPinInput.value.trim();
    if (pin.length < 4) {
        setLockMessage("Use at least 4 digits or characters for the PIN.", "error");
        return;
    }

    const durationHours = Number.parseInt(limitLockDurationInput.value, 10);
    if (!Number.isFinite(durationHours) || durationHours < 1) {
        setLockMessage("Choose a lock duration.", "error");
        return;
    }

    const currentSettings = await getSettings();
    if (isLimitLocked(currentSettings)) {
        setLockMessage("The daily limit is already locked.", "error");
        await render();
        return;
    }

    const salt = createSalt();
    const pinHash = await hashPin(pin, salt);
    const latestSettings = await getSettings();
    if (isLimitLocked(latestSettings)) {
        setLockMessage("The daily limit was locked in another tab.", "error");
        await render();
        return;
    }

    const lockedUntil = new Date(Date.now() + durationHours * 60 * 60 * 1000);
    const settings = {
        ...latestSettings,
        dailyLimit: sanitizeDailyLimit(dailyLimitInput.value),
        limitLock: {
            salt,
            pinHash,
            lockedUntil: lockedUntil.toISOString(),
            createdAt: new Date().toISOString(),
        },
    };

    await storageSet({ [STORAGE_KEYS.settings]: settings });
    limitLockPinInput.value = "";
    setLockMessage(`Daily limit locked until ${formatLockDate(lockedUntil)}.`, "success");
    await render();
}

async function unlockDailyLimit(event) {
    event.preventDefault();

    const settings = await getSettings();
    if (!settings.limitLock) {
        setLockMessage("The daily limit is not locked.", "error");
        await render();
        return;
    }

    const accepted = await verifyPin(limitUnlockPinInput.value.trim(), settings.limitLock);
    if (!accepted) {
        setLockMessage("That PIN did not unlock the daily limit.", "error");
        return;
    }

    await storageSet({
        [STORAGE_KEYS.settings]: {
            ...settings,
            limitLock: null,
        },
    });
    limitUnlockPinInput.value = "";
    setLockMessage("Daily limit unlocked.", "success");
    await render();
}

async function clearToday() {
    const settings = await getSettings();
    if (isLimitLocked(settings)) {
        setLockMessage("Unlock the daily limit before clearing today's budget.", "error");
        await render();
        return;
    }

    const response = await sendRuntimeMessage({
        type: "clear-today-ledger",
        budgetDate: todayKey(),
    });
    if (!response?.ok || response.cleared === false) {
        setLockMessage("Unlock the daily limit before clearing today's budget.", "error");
        await render();
        return;
    }

    await render();
}

async function getSettings() {
    const data = await storageGet(STORAGE_KEYS.settings);
    return normalizeSettings(data[STORAGE_KEYS.settings]);
}

async function getLedger() {
    const data = await storageGet(STORAGE_KEYS.ledger);
    return normalizeLedger(data[STORAGE_KEYS.ledger]);
}

function storageGet(keys) {
    return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
}

function storageSet(values) {
    return new Promise((resolve) => chrome.storage.local.set(values, resolve));
}

function sendRuntimeMessage(message) {
    return new Promise((resolve) => chrome.runtime.sendMessage(message, resolve));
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

function renderLimitLock(settings) {
    const locked = isLimitLocked(settings);
    dailyLimitInput.disabled = locked;
    enabledToggle.disabled = locked;
    blockHomeToggle.disabled = locked;
    blockShortsToggle.disabled = locked;
    clearTodayButton.disabled = locked;
    limitLockForm.hidden = locked;
    limitUnlockForm.hidden = !locked;

    if (locked) {
        limitLockStatus.textContent = `Locked until ${formatLockDate(new Date(settings.limitLock.lockedUntil))}. Extension controls and today's budget reset are locked too.`;
        return;
    }

    if (settings.limitLock) {
        limitLockStatus.textContent = "Previous lock expired. Set a new PIN to lock this number again.";
        return;
    }

    limitLockStatus.textContent = "Limit is editable. Lock it with a PIN when you want friction around changing it.";
}

function isLimitLocked(settings) {
    return isActiveLimitLock(settings.limitLock);
}

function isActiveLimitLock(limitLock) {
    const lockedUntil = Date.parse(limitLock?.lockedUntil);
    return Number.isFinite(lockedUntil) && lockedUntil > Date.now();
}

function setLockMessage(message, kind) {
    limitLockMessage.textContent = message;
    limitLockMessage.classList.toggle("error", kind === "error");
    limitLockMessage.classList.toggle("success", kind === "success");
}

function createSalt() {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function hashPin(pin, salt) {
    const encoded = new TextEncoder().encode(`${salt}:${pin}`);
    const digest = await crypto.subtle.digest("SHA-256", encoded);
    return [...new Uint8Array(digest)]
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("");
}

async function verifyPin(pin, limitLock) {
    if (!pin || !limitLock) {
        return false;
    }

    const pinHash = await hashPin(pin, limitLock.salt);
    return pinHash === limitLock.pinHash;
}

function formatLockDate(date) {
    return new Intl.DateTimeFormat(undefined, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
    }).format(date);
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
            hashtags: Array.isArray(entry.hashtags) ? entry.hashtags : [],
            watchedSeconds: Number.isFinite(Number(entry.watchedSeconds))
                ? Math.max(0, Number(entry.watchedSeconds))
                : 0,
            watchTimeTracked: entry.watchTimeTracked === true,
        }));
}

function getTodayEntries(ledger) {
    return ledger.filter((entry) => entry.budgetDate === todayKey());
}

function todayKey() {
    const date = new Date();
    return [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0"),
    ].join("-");
}

function isWithinLastDays(entry, days) {
    const timestamp = Date.parse(entry.lastWatchedAt || entry.completedAt || entry.addedAt);
    if (!Number.isFinite(timestamp)) {
        return false;
    }

    return Date.now() - timestamp <= days * 24 * 60 * 60 * 1000;
}

function sumWatchedSeconds(entries) {
    return entries.reduce((total, entry) => {
        const watched = Number(entry.watchedSeconds);
        if (Number.isFinite(watched) && watched > 0) {
            return total + watched;
        }

        const duration = Number(entry.durationSeconds);
        if (
            !entry.watchTimeTracked &&
            entry.completedAt &&
            Number.isFinite(duration) &&
            duration > 0
        ) {
            return total + duration;
        }

        return total;
    }, 0);
}

function formatDuration(totalSeconds) {
    const seconds = Math.max(0, Math.round(Number(totalSeconds) || 0));
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);

    if (hours > 0) {
        return `${hours}h ${minutes}m`;
    }

    return `${minutes}m`;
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
