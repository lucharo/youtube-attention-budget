"use strict";

const BudgetDomain = globalThis.AttentionBudgetDomain;
const { STORAGE_KEYS } = BudgetDomain;

const historySearch = document.getElementById("historySearch");
const shuffleHistory = document.getElementById("shuffleHistory");
const statsLine = document.getElementById("statsLine");
const historyList = document.getElementById("historyList");

let ledger = [];
let settings = BudgetDomain.normalizeSettings();
let filteredEntries = [];

init();

async function init() {
    historySearch.addEventListener("input", render);
    shuffleHistory.addEventListener("click", openRandomEntry);
    chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== "local") {
            return;
        }

        if (changes[STORAGE_KEYS.ledger]) {
            ledger = normalizeLedger(changes[STORAGE_KEYS.ledger].newValue);
        }
        if (changes[STORAGE_KEYS.settings]) {
            settings = BudgetDomain.normalizeSettings(
                changes[STORAGE_KEYS.settings].newValue,
            );
        }
        render();
    });

    [ledger, settings] = await Promise.all([getLedger(), getSettings()]);
    render();
}

function render() {
    const query = historySearch.value.trim().toLowerCase();
    filteredEntries = ledger
        .filter((entry) => matchesQuery(entry, query))
        .slice()
        .reverse();

    const weekEntries = ledger.filter((entry) => isAddedWithinLastDays(entry, 7));
    const watchedWindowSeconds = BudgetDomain.getRollingWatchedSeconds(
        ledger,
        Date.now(),
        settings,
    );
    const watchedWeekSeconds = BudgetDomain.sumWatchedSeconds(weekEntries);
    const hashtags = new Set(weekEntries.flatMap((entry) => entry.hashtags || []));

    statsLine.textContent = `${ledger.length} attention entries saved locally. ${BudgetDomain.formatDuration(watchedWindowSeconds)} watched on active budget entries. ${weekEntries.length} videos added in the last 7 days, ${BudgetDomain.formatDuration(watchedWeekSeconds)} watched${hashtags.size ? ` across ${hashtags.size} hashtags` : ""}.`;

    if (!filteredEntries.length) {
        replaceWithTrustedMarkup(
            historyList,
            `<div class="empty">${query ? "No local budget history matches that search." : "No budget history yet. Approve a YouTube video and it will appear here."}</div>`,
        );
        return;
    }

    replaceWithTrustedMarkup(
        historyList,
        filteredEntries
            .map(
                (entry) => `
                <a class="history-card" href="${escapeAttribute(entry.url)}">
                    <img src="${escapeAttribute(entry.thumbnailUrl)}" alt="" />
                    <strong>${escapeHtml(entry.title)}</strong>
                    <span>${escapeHtml(formatEntryMeta(entry))}</span>
                </a>
            `,
            )
            .join(""),
    );
}

function replaceWithTrustedMarkup(target, markup) {
    const parsedBody = new DOMParser().parseFromString(markup, "text/html").body;
    target.replaceChildren(...Array.from(parsedBody.childNodes));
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
    const status = entry.budgetExempt
        ? "Whitelisted"
        : entry.completedAt
          ? "Finished"
          : "Budgeted";
    const watched = BudgetDomain.formatDuration(
        BudgetDomain.getWatchedSeconds(entry),
    );
    const date = new Date(entry.completedAt || entry.addedAt).toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
    });
    const tags = entry.hashtags?.length ? ` - ${entry.hashtags.slice(0, 3).join(" ")}` : "";

    return `${status} ${date} - ${watched} watched${tags}`;
}

async function getLedger() {
    const data = await storageGet(STORAGE_KEYS.ledger);
    return normalizeLedger(data[STORAGE_KEYS.ledger]);
}

async function getSettings() {
    const data = await storageGet(STORAGE_KEYS.settings);
    return BudgetDomain.normalizeSettings(data[STORAGE_KEYS.settings]);
}

function storageGet(keys) {
    return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
}

function normalizeLedger(value) {
    return BudgetDomain.normalizeLedger(value);
}

function isAddedWithinLastDays(entry, days) {
    const timestamp = Date.parse(entry.addedAt);
    if (!Number.isFinite(timestamp)) {
        return false;
    }

    return Date.now() - timestamp <= days * 24 * 60 * 60 * 1000;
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
