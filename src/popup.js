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

const BUDGET_WINDOW_MS = 24 * 60 * 60 * 1000;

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

let pendingLimitIncrease = null;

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
    const budgetWindowEntries = getBudgetWindowEntries(ledger);
    const remaining = Math.max(settings.dailyLimit - budgetWindowEntries.length, 0);
    const completedWindow = budgetWindowEntries.filter((entry) => entry.completedAt);
    const weekEntries = ledger.filter((entry) => isAddedWithinLastDays(entry, 7));
    const watchedWindowSeconds = sumWatchedSeconds(budgetWindowEntries);
    const watchedWeekSeconds = sumWatchedSeconds(weekEntries);
    const hashtags = new Set(weekEntries.flatMap((entry) => entry.hashtags || []));

    enabledToggle.checked = settings.enabled;
    blockHomeToggle.checked = settings.blockHome;
    blockShortsToggle.checked = settings.blockShorts;
    dailyLimitInput.value = settings.dailyLimit;
    renderLimitLock(settings);

    remainingCount.textContent = String(remaining);
    summaryText.textContent = `${budgetWindowEntries.length} of ${settings.dailyLimit} videos used in the last 24 hours. ${completedWindow.length} finished.`;
    statsText.textContent = `${formatDuration(watchedWindowSeconds)} watched on videos added in the last 24 hours. ${weekEntries.length} videos added in the last 7 days, ${formatDuration(watchedWeekSeconds)} watched${hashtags.size ? ` across ${hashtags.size} hashtags` : ""}.`;

    todayList.innerHTML = renderEntries(
        budgetWindowEntries.slice().reverse(),
        "No videos in the last 24 hours. Open a video and add it when you want it counted.",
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
    const requestedLimit = sanitizeDailyLimit(dailyLimitInput.value);
    const limitIncreased = requestedLimit > currentSettings.dailyLimit;

    if (isLimitLocked(currentSettings) && limitIncreased) {
        pendingLimitIncrease = requestedLimit;
        dailyLimitInput.value = currentSettings.dailyLimit;
        renderLimitLock(currentSettings);
        setLockMessage(
            `Enter the PIN to raise the limit from ${currentSettings.dailyLimit} to ${requestedLimit}.`,
            "error",
        );
        limitUnlockPinInput.focus();
        return;
    }

    const response = await sendRuntimeMessage({
        type: "save-settings",
        updates: {
            enabled: enabledToggle.checked,
            blockHome: blockHomeToggle.checked,
            blockShorts: blockShortsToggle.checked,
            dailyLimit: requestedLimit,
        },
    });
    if (!response?.ok || !response.saved) {
        if (response?.reason === "pin-required") {
            pendingLimitIncrease = requestedLimit;
            dailyLimitInput.value = response.settings?.dailyLimit || currentSettings.dailyLimit;
            renderLimitLock(normalizeSettings(response.settings));
            setLockMessage(
                `Enter the PIN to raise the limit from ${dailyLimitInput.value} to ${requestedLimit}.`,
                "error",
            );
            limitUnlockPinInput.focus();
            return;
        }

        setLockMessage("Settings could not be saved. Try again.", "error");
        await render();
        return;
    }

    const savedSettings = normalizeSettings(response.settings);
    if (savedSettings.dailyLimit < currentSettings.dailyLimit) {
        pendingLimitIncrease = null;
        setLockMessage("Lower limit saved. Good call.", "success");
    } else if (!limitIncreased && !pendingLimitIncrease) {
        setLockMessage("", "");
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
        setLockMessage("Strict mode is already on.", "error");
        await render();
        return;
    }

    const salt = createSalt();
    const pinHash = await hashPin(pin, salt);
    const latestSettings = await getSettings();
    if (isLimitLocked(latestSettings)) {
        setLockMessage("Strict mode was turned on in another tab.", "error");
        await render();
        return;
    }

    const lockedUntil = new Date(Date.now() + durationHours * 60 * 60 * 1000);
    const settings = {
        enabled: enabledToggle.checked,
        blockHome: blockHomeToggle.checked,
        blockShorts: blockShortsToggle.checked,
        dailyLimit: sanitizeDailyLimit(dailyLimitInput.value),
        limitLock: {
            salt,
            pinHash,
            lockedUntil: lockedUntil.toISOString(),
            createdAt: new Date().toISOString(),
        },
    };

    const response = await sendRuntimeMessage({
        type: "enable-strict-mode",
        settings,
    });
    if (!response?.ok || !response.saved) {
        setLockMessage(
            response?.reason === "already-active"
                ? "Strict mode is already on."
                : "Strict mode could not be turned on. Try again.",
            "error",
        );
        await render();
        return;
    }

    limitLockPinInput.value = "";
    pendingLimitIncrease = null;
    setLockMessage(`Strict mode is on until ${formatLockDate(lockedUntil)}.`, "success");
    await render();
}

async function unlockDailyLimit(event) {
    event.preventDefault();

    const settings = await getSettings();
    const requestedLimit = pendingLimitIncrease;
    if (!requestedLimit || requestedLimit <= settings.dailyLimit) {
        setLockMessage("Choose a higher daily limit first.", "error");
        await render();
        return;
    }

    const response = await sendRuntimeMessage({
        type: "increase-daily-limit",
        dailyLimit: requestedLimit,
        pin: limitUnlockPinInput.value.trim(),
    });
    if (!response?.ok || !response.saved) {
        setLockMessage(
            response?.reason === "invalid-pin"
                ? "That PIN did not approve the increase."
                : "Limit increase could not be saved. Try again.",
            "error",
        );
        if (response?.reason !== "invalid-pin") {
            await render();
        }
        return;
    }

    pendingLimitIncrease = null;
    limitUnlockPinInput.value = "";
    setLockMessage(`Limit increased to ${requestedLimit}.`, "success");
    await render();
}

async function clearToday() {
    const response = await sendRuntimeMessage({
        type: "clear-today-ledger",
    });
    if (!response?.ok || response.cleared === false) {
        setLockMessage("Could not clear the last 24 hours.", "error");
        await render();
        return;
    }

    setLockMessage("Last 24 hours cleared.", "success");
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
    clearTodayButton.disabled = locked;
    clearTodayButton.title = locked
        ? "Strict mode is on, so the 24-hour budget cannot be cleared yet."
        : "";
    limitLockForm.hidden = locked;
    limitUnlockForm.hidden = !(locked && pendingLimitIncrease);

    if (locked) {
        limitLockStatus.textContent = `Strict mode is on until ${formatLockDate(new Date(settings.limitLock.lockedUntil))}. Decreases save right away. Increases need the PIN.`;
        return;
    }

    if (pendingLimitIncrease) {
        pendingLimitIncrease = null;
    }

    if (settings.limitLock) {
        limitLockStatus.textContent = "Strict mode expired. Turn it on again if you want a PIN before increases.";
        return;
    }

    limitLockStatus.textContent = "Daily limit is editable. Strict mode asks for a PIN before increases.";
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

function getBudgetWindowEntries(ledger) {
    return ledger.filter(isWithinBudgetWindow);
}

function isAddedWithinLastDays(entry, days) {
    const timestamp = Date.parse(entry.addedAt);
    if (!Number.isFinite(timestamp)) {
        return false;
    }

    return Date.now() - timestamp <= days * 24 * 60 * 60 * 1000;
}

function isWithinBudgetWindow(entry) {
    const timestamp = Date.parse(entry.addedAt);
    return Number.isFinite(timestamp) && Date.now() - timestamp <= BUDGET_WINDOW_MS;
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
