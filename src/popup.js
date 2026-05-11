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

    enabledToggle.checked = settings.enabled;
    blockHomeToggle.checked = settings.blockHome;
    blockShortsToggle.checked = settings.blockShorts;
    dailyLimitInput.value = settings.dailyLimit;

    remainingCount.textContent = String(remaining);
    summaryText.textContent = `${todayEntries.length} of ${settings.dailyLimit} videos added today. ${completedToday.length} finished.`;
    statsText.textContent = `${formatDuration(watchedTodaySeconds)} watched today. ${weekEntries.length} videos and ${formatDuration(watchedWeekSeconds)} watched in the last 7 days${hashtags.size ? ` across ${hashtags.size} hashtags` : ""}.`;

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
    const settings = {
        enabled: enabledToggle.checked,
        blockHome: blockHomeToggle.checked,
        blockShorts: blockShortsToggle.checked,
        dailyLimit: sanitizeDailyLimit(dailyLimitInput.value),
    };

    await storageSet({ [STORAGE_KEYS.settings]: settings });
    await render();
}

async function clearToday() {
    const ledger = await getLedger();
    await storageSet({
        [STORAGE_KEYS.ledger]: ledger.filter(
            (entry) => entry.budgetDate !== todayKey(),
        ),
    });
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
        if (entry.completedAt && Number.isFinite(duration) && duration > 0) {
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
