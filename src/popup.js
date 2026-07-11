"use strict";

const BudgetDomain = globalThis.AttentionBudgetDomain;
const { STORAGE_KEYS } = BudgetDomain;

const tabs = [...document.querySelectorAll(".tab")];
const panels = {
    window: document.getElementById("windowPanel"),
    history: document.getElementById("historyPanel"),
    about: document.getElementById("aboutPanel"),
};
const countRemaining = document.getElementById("countRemaining");
const timeRemaining = document.getElementById("timeRemaining");
const summaryText = document.getElementById("summaryText");
const windowList = document.getElementById("windowList");
const historyList = document.getElementById("historyList");
const enabledToggle = document.getElementById("enabledToggle");
const humanCurationToggle = document.getElementById("humanCurationToggle");
const blockShortsToggle = document.getElementById("blockShortsToggle");
const countBudgetToggle = document.getElementById("countBudgetToggle");
const countLimitInput = document.getElementById("countLimitInput");
const timeBudgetToggle = document.getElementById("timeBudgetToggle");
const timeLimitInput = document.getElementById("timeLimitInput");
const rewatchPolicyInput = document.getElementById("rewatchPolicyInput");
const privateAccessStatus = document.getElementById("privateAccessStatus");
const strictModeStatus = document.getElementById("strictModeStatus");
const strictModeForm = document.getElementById("strictModeForm");
const strictModePinInput = document.getElementById("strictModePinInput");
const strictModeDurationInput = document.getElementById("strictModeDurationInput");
const disableStrictModeButton = document.getElementById("disableStrictModeButton");
const approvalForm = document.getElementById("approvalForm");
const approvalTitle = document.getElementById("approvalTitle");
const approvalPinInput = document.getElementById("approvalPinInput");
const advancedSettings = document.querySelector(".advanced-settings");
const settingsMessage = document.getElementById("settingsMessage");
const exemptionsList = document.getElementById("exemptionsList");
const clearWindowButton = document.getElementById("clearWindowButton");
const budgetHistoryLink = document.getElementById("budgetHistoryLink");

let pendingAction = null;

init();

async function init() {
    tabs.forEach((tab) => {
        tab.addEventListener("click", () => setActiveTab(tab.dataset.tab));
    });

    [
        enabledToggle,
        humanCurationToggle,
        blockShortsToggle,
        countBudgetToggle,
        countLimitInput,
        timeBudgetToggle,
        timeLimitInput,
        rewatchPolicyInput,
    ].forEach((control) => control.addEventListener("change", saveSettingsFromForm));

    strictModeForm.addEventListener("submit", enableStrictMode);
    disableStrictModeButton.addEventListener("click", requestDisableStrictMode);
    approvalForm.addEventListener("submit", approvePendingAction);
    clearWindowButton.addEventListener("click", clearActiveWindow);
    exemptionsList.addEventListener("click", removeExemption);
    chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== "local") {
            return;
        }

        if (changes[STORAGE_KEYS.settings]) {
            render();
        } else if (changes[STORAGE_KEYS.ledger]) {
            render({ updateSettingsForm: false });
        }
    });
    budgetHistoryLink.href = chrome.runtime.getURL("src/history.html");

    await Promise.all([render(), renderPrivateAccess()]);
}

async function render({ updateSettingsForm = true } = {}) {
    const [settings, ledger] = await Promise.all([getSettings(), getLedger()]);
    const usage = BudgetDomain.getBudgetUsage(settings, ledger);
    const weekEntries = ledger.filter((entry) => isAddedWithinLastDays(entry, 7));

    countRemaining.textContent = settings.countBudgetEnabled
        ? String(usage.countRemaining)
        : "Off";
    timeRemaining.textContent = settings.timeBudgetEnabled
        ? BudgetDomain.formatDuration(usage.timeRemainingSeconds)
        : "Off";
    summaryText.textContent = `${usage.countUsed} videos and ${BudgetDomain.formatDuration(usage.watchedSeconds)} watched in the last 24 hours. ${weekEntries.length} videos in the last 7 days.`;

    if (updateSettingsForm) {
        enabledToggle.checked = settings.enabled;
        humanCurationToggle.checked = settings.humanCuration;
        blockShortsToggle.checked = settings.blockShorts;
        countBudgetToggle.checked = settings.countBudgetEnabled;
        countLimitInput.value = settings.countLimit;
        countLimitInput.disabled = !settings.countBudgetEnabled;
        timeBudgetToggle.checked = settings.timeBudgetEnabled;
        timeLimitInput.value = settings.timeLimitMinutes;
        timeLimitInput.disabled = !settings.timeBudgetEnabled;
        rewatchPolicyInput.value = settings.rewatchPolicy;
    }

    replaceWithTrustedMarkup(
        windowList,
        renderEntries(
            usage.entries.slice().reverse(),
            "No budgeted videos in the last 24 hours.",
        ),
    );
    replaceWithTrustedMarkup(
        historyList,
        renderEntries(
            ledger.slice().reverse(),
            "Your local attention history is empty.",
        ),
    );
    if (updateSettingsForm) {
        renderStrictMode(settings);
        renderExemptions(settings.exemptVideos);
    }
}

function setActiveTab(tabName) {
    tabs.forEach((tab) => tab.classList.toggle("active", tab.dataset.tab === tabName));
    Object.entries(panels).forEach(([name, panel]) => {
        panel.classList.toggle("active", name === tabName);
    });
}

function renderEntries(entries, emptyText) {
    if (!entries.length) {
        return `<div class="empty">${escapeHtml(emptyText)}</div>`;
    }

    return entries
        .map(
            (entry) => `
                <a class="video-item" href="${escapeAttribute(entry.url)}" target="_blank">
                    <img src="${escapeAttribute(entry.thumbnailUrl)}" alt="" />
                    <span>
                        <strong>${escapeHtml(entry.title)}</strong>
                        <span>${escapeHtml(formatEntryMeta(entry))}</span>
                    </span>
                </a>
            `,
        )
        .join("");
}

function formatEntryMeta(entry) {
    const status = entry.budgetExempt
        ? "Whitelisted"
        : entry.completedAt
          ? "Finished"
          : "Budgeted";
    const watched = BudgetDomain.formatDuration(BudgetDomain.getWatchedSeconds(entry));
    const date = new Date(entry.completedAt || entry.addedAt).toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
    });
    return `${status} ${date} - ${watched} watched`;
}

async function saveSettingsFromForm() {
    const updates = getSettingsFormValues();
    const response = await sendRuntimeMessage({ type: "save-settings", updates });
    if (response?.ok && response.saved) {
        pendingAction = null;
        setSettingsMessage("Settings saved.", "success");
        await render();
        return;
    }

    if (response?.reason === "pin-required") {
        pendingAction = {
            type: "save-settings",
            updates,
            title: "PIN required to weaken protection",
            success: "Protected settings updated.",
        };
        showApprovalForm();
        await render();
        return;
    }

    setSettingsMessage("Settings could not be saved.", "error");
    await render();
}

function getSettingsFormValues() {
    return {
        enabled: enabledToggle.checked,
        humanCuration: humanCurationToggle.checked,
        blockShorts: blockShortsToggle.checked,
        countBudgetEnabled: countBudgetToggle.checked,
        countLimit: BudgetDomain.sanitizeCountLimit(countLimitInput.value),
        timeBudgetEnabled: timeBudgetToggle.checked,
        timeLimitMinutes: BudgetDomain.sanitizeTimeLimitMinutes(timeLimitInput.value),
        rewatchPolicy: rewatchPolicyInput.value,
    };
}

async function enableStrictMode(event) {
    event.preventDefault();
    const pin = strictModePinInput.value.trim();
    if (pin.length < 4) {
        setSettingsMessage("Use at least 4 digits or characters for the PIN.", "error");
        return;
    }

    const durationHours = Number.parseInt(strictModeDurationInput.value, 10);
    const salt = createSalt();
    const settings = BudgetDomain.normalizeSettings({
        ...getSettingsFormValues(),
        limitLock: {
            salt,
            pinHash: await hashPin(pin, salt),
            lockedUntil: new Date(Date.now() + durationHours * 60 * 60 * 1000).toISOString(),
            createdAt: new Date().toISOString(),
        },
    });
    const response = await sendRuntimeMessage({ type: "enable-strict-mode", settings });
    if (!response?.ok || !response.saved) {
        setSettingsMessage("Strict mode could not be enabled.", "error");
        return;
    }

    strictModePinInput.value = "";
    setSettingsMessage("Strict mode enabled.", "success");
    await render();
}

function requestDisableStrictMode() {
    pendingAction = {
        type: "disable-strict-mode",
        title: "PIN required to turn off strict mode",
        success: "Strict mode disabled.",
    };
    showApprovalForm();
}

async function clearActiveWindow() {
    const response = await sendRuntimeMessage({ type: "clear-active-window" });
    if (response?.ok && response.cleared) {
        setSettingsMessage("Active 24-hour window cleared.", "success");
        await render();
        return;
    }

    if (response?.reason === "pin-required") {
        pendingAction = {
            type: "clear-active-window",
            title: "PIN required to clear active usage",
            success: "Active 24-hour window cleared.",
        };
        showApprovalForm();
        return;
    }

    setSettingsMessage("Active usage could not be cleared.", "error");
}

async function approvePendingAction(event) {
    event.preventDefault();
    if (!pendingAction) {
        return;
    }

    const pin = approvalPinInput.value.trim();
    let message;
    if (pendingAction.type === "save-settings") {
        message = {
            type: "save-settings",
            updates: pendingAction.updates,
            pin,
        };
    } else {
        message = { type: pendingAction.type, pin };
    }

    const response = await sendRuntimeMessage(message);
    const succeeded =
        response?.ok &&
        (response.saved === true || response.cleared === true);
    if (!succeeded) {
        setSettingsMessage(
            response?.reason === "invalid-pin"
                ? "That PIN did not approve the action."
                : "The protected action could not be completed.",
            "error",
        );
        approvalPinInput.select();
        return;
    }

    const success = pendingAction.success;
    pendingAction = null;
    approvalPinInput.value = "";
    approvalForm.hidden = true;
    setSettingsMessage(success, "success");
    await render();
}

function showApprovalForm() {
    advancedSettings.open = true;
    approvalTitle.textContent = pendingAction.title;
    approvalForm.hidden = false;
    approvalPinInput.value = "";
    approvalPinInput.focus();
}

function renderStrictMode(settings) {
    const locked = BudgetDomain.isLimitLocked(settings);
    strictModeForm.hidden = locked;
    disableStrictModeButton.hidden = !locked;
    if (locked) {
        strictModeStatus.textContent = `On until ${formatLockDate(settings.limitLock.lockedUntil)}. Ask someone you trust to retain the PIN.`;
    } else {
        strictModeStatus.textContent = "PIN approval protects over-budget viewing and weaker settings.";
    }
    approvalForm.hidden = !pendingAction;
    if (pendingAction) {
        advancedSettings.open = true;
        approvalTitle.textContent = pendingAction.title;
    } else {
        approvalTitle.textContent = "PIN required";
        approvalPinInput.value = "";
    }
}

function renderExemptions(videos) {
    if (!videos.length) {
        replaceWithTrustedMarkup(
            exemptionsList,
            '<p class="empty compact">No whitelisted videos.</p>',
        );
        return;
    }

    replaceWithTrustedMarkup(
        exemptionsList,
        videos
            .map(
                (video) => `
                <div class="exemption-row">
                    <a href="${escapeAttribute(video.url)}" target="_blank">${escapeHtml(video.title)}</a>
                    <button type="button" data-remove-exemption="${escapeAttribute(video.videoId)}" aria-label="Remove ${escapeAttribute(video.title)} from the whitelist">Remove</button>
                </div>
            `,
            )
            .join(""),
    );
}

function replaceWithTrustedMarkup(target, markup) {
    const parsedBody = new DOMParser().parseFromString(markup, "text/html").body;
    target.replaceChildren(...Array.from(parsedBody.childNodes));
}

async function removeExemption(event) {
    const button = event.target.closest("[data-remove-exemption]");
    if (!button) {
        return;
    }

    const response = await sendRuntimeMessage({
        type: "remove-exempt-video",
        videoId: button.dataset.removeExemption,
    });
    setSettingsMessage(
        response?.ok && response.saved
            ? "Video removed from the whitelist."
            : "Video could not be removed from the whitelist.",
        response?.ok && response.saved ? "success" : "error",
    );
    await render();
}

async function renderPrivateAccess() {
    const allowed = await isPrivateAccessAllowed();
    privateAccessStatus.textContent = allowed
        ? "Private-window coverage is on."
        : "Private windows are not covered. Enable private/incognito access in your browser's extension settings.";
    privateAccessStatus.classList.toggle("warning", !allowed);
}

function isPrivateAccessAllowed() {
    return new Promise((resolve) => {
        let settled = false;
        const finish = (allowed) => {
            if (!settled) {
                settled = true;
                resolve(Boolean(allowed));
            }
        };
        try {
            const result = chrome.extension.isAllowedIncognitoAccess(finish);
            if (result?.then) {
                result.then(finish).catch(() => finish(false));
            }
        } catch {
            finish(false);
        }
    });
}

async function getSettings() {
    const data = await storageGet(STORAGE_KEYS.settings);
    return BudgetDomain.normalizeSettings(data[STORAGE_KEYS.settings]);
}

async function getLedger() {
    const data = await storageGet(STORAGE_KEYS.ledger);
    return BudgetDomain.normalizeLedger(data[STORAGE_KEYS.ledger]);
}

function storageGet(keys) {
    return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
}

function sendRuntimeMessage(message) {
    return new Promise((resolve) => {
        chrome.runtime.sendMessage(message, (response) => {
            const error = chrome.runtime.lastError;
            resolve(
                error
                    ? { ok: false, error: error.message }
                    : response || { ok: false, error: "No background response." },
            );
        });
    });
}

function setSettingsMessage(message, kind) {
    settingsMessage.textContent = message;
    settingsMessage.classList.toggle("error", kind === "error");
    settingsMessage.classList.toggle("success", kind === "success");
}

function isAddedWithinLastDays(entry, days) {
    const timestamp = Date.parse(entry.addedAt);
    return Number.isFinite(timestamp) && Date.now() - timestamp <= days * 86400000;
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

function formatLockDate(value) {
    return new Intl.DateTimeFormat(undefined, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
    }).format(new Date(value));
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
