"use strict";

const STORAGE_KEYS = {
    ledger: "ytBudgetLedger",
};

const historySearch = document.getElementById("historySearch");
const shuffleHistory = document.getElementById("shuffleHistory");
const statsLine = document.getElementById("statsLine");
const historyList = document.getElementById("historyList");

const BUDGET_WINDOW_MS = 24 * 60 * 60 * 1000;

let ledger = [];
let filteredEntries = [];

init();

async function init() {
    historySearch.addEventListener("input", render);
    shuffleHistory.addEventListener("click", openRandomEntry);
    chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== "local" || !changes[STORAGE_KEYS.ledger]) {
            return;
        }

        ledger = normalizeLedger(changes[STORAGE_KEYS.ledger].newValue);
        render();
    });

    ledger = await getLedger();
    render();
}

function render() {
    const query = historySearch.value.trim().toLowerCase();
    filteredEntries = ledger
        .filter((entry) => matchesQuery(entry, query))
        .slice()
        .reverse();

    const weekEntries = ledger.filter((entry) => isAddedWithinLastDays(entry, 7));
    const watchedWindowSeconds = sumWatchedSeconds(getBudgetWindowEntries(ledger));
    const watchedWeekSeconds = sumWatchedSeconds(weekEntries);
    const hashtags = new Set(weekEntries.flatMap((entry) => entry.hashtags || []));

    statsLine.textContent = `${ledger.length} budgeted videos saved locally. ${formatDuration(watchedWindowSeconds)} watched on videos added in the last 24 hours. ${weekEntries.length} videos added in the last 7 days, ${formatDuration(watchedWeekSeconds)} watched${hashtags.size ? ` across ${hashtags.size} hashtags` : ""}.`;

    if (!filteredEntries.length) {
        historyList.innerHTML = `<div class="empty">${query ? "No local budget history matches that search." : "No budget history yet. Approve a YouTube video and it will appear here."}</div>`;
        return;
    }

    historyList.innerHTML = filteredEntries
        .map(
            (entry) => `
                <a class="history-card" href="${escapeAttribute(entry.url)}">
                    <img src="${escapeAttribute(entry.thumbnailUrl)}" alt="" />
                    <strong>${escapeHtml(entry.title)}</strong>
                    <span>${escapeHtml(formatEntryMeta(entry))}</span>
                </a>
            `,
        )
        .join("");
}

function matchesQuery(entry, query) {
    if (!query) {
        return true;
    }

    const haystack = [
        entry.title,
        entry.mediaType,
        entry.budgetDate,
        ...(entry.hashtags || []),
    ]
        .join(" ")
        .toLowerCase();

    return haystack.includes(query);
}

function openRandomEntry() {
    if (!filteredEntries.length) {
        return;
    }

    const entry = filteredEntries[Math.floor(Math.random() * filteredEntries.length)];
    window.location.assign(entry.url);
}

function formatEntryMeta(entry) {
    const status = entry.completedAt ? "Finished" : "Budgeted";
    const watched = formatDuration(getWatchedSeconds(entry));
    const date = new Date(entry.completedAt || entry.addedAt).toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
    });
    const tags = entry.hashtags?.length ? ` - ${entry.hashtags.slice(0, 3).join(" ")}` : "";

    return `${status} ${date} - ${watched} watched${tags}`;
}

function getWatchedSeconds(entry) {
    const watched = Number(entry.watchedSeconds);
    if (Number.isFinite(watched) && watched > 0) {
        return watched;
    }

    const duration = Number(entry.durationSeconds);
    if (
        !entry.watchTimeTracked &&
        entry.completedAt &&
        Number.isFinite(duration) &&
        duration > 0
    ) {
        return duration;
    }

    return 0;
}

async function getLedger() {
    const data = await storageGet(STORAGE_KEYS.ledger);
    return normalizeLedger(data[STORAGE_KEYS.ledger]);
}

function storageGet(keys) {
    return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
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
                    : `https://i.ytimg.com/vi/${encodeURIComponent(entry.videoId)}/mqdefault.jpg`,
            watchedSeconds: Number.isFinite(Number(entry.watchedSeconds))
                ? Math.max(0, Number(entry.watchedSeconds))
                : 0,
            watchTimeTracked: entry.watchTimeTracked === true,
            hashtags: Array.isArray(entry.hashtags) ? entry.hashtags : [],
        }));
}

function isAddedWithinLastDays(entry, days) {
    const timestamp = Date.parse(entry.addedAt);
    if (!Number.isFinite(timestamp)) {
        return false;
    }

    return Date.now() - timestamp <= days * 24 * 60 * 60 * 1000;
}

function getBudgetWindowEntries(entries) {
    return entries.filter(isWithinBudgetWindow);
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
