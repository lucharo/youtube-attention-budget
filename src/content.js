"use strict";

const BudgetDomain = globalThis.AttentionBudgetDomain;
const { DEFAULT_SETTINGS, STORAGE_KEYS } = BudgetDomain;

const ROUTE_CHECK_MS = 400;
const WATCH_LATER_RETRY_MS = 600;
const PROGRESS_SYNC_MS = 5000;
const CONSENT_RETRY_MS = 1000;
const PROMPT_CANCELLED = Symbol("yt-budget-prompt-cancelled");

let currentRouteKey = BudgetDomain.getYouTubeRouteKey(window.location.href);
let currentMediaKey = null;
let routeTimer = null;
let routeGeneration = 0;
let routeRunPromise = null;
let pendingRouteOptions = null;
let watchLaterRetryTimer = null;
let watchLaterObserver = null;
let watchLaterRowsHost = null;
let consentRetryTimer = null;
let lockExpiryTimer = null;
let homeGateRenderToken = 0;
let watchLaterRenderToken = 0;
let homeGateRenderSignature = null;
let watchLaterRenderSignature = null;
let activeVideoTracker = null;
let promptPausedMediaKey = null;
let videoTrackerGeneration = 0;
let videoTrackerRetryTimer = null;
let pendingPrompt = null;
let activePrompt = null;

boot();

async function boot() {
    installRouteWatcher();
    installStorageWatcher();

    applyRuntimeSettings(await getSettings());

    await handleRoute();
}

function applyRuntimeSettings(settings) {
    const runtimeSettings = settings;
    document.documentElement.classList.toggle(
        "yt-budget-enabled",
        runtimeSettings.enabled,
    );
    document.documentElement.classList.toggle(
        "yt-budget-human-curation",
        runtimeSettings.enabled && runtimeSettings.humanCuration,
    );
    scheduleLockExpiry(settings);
    return runtimeSettings;
}

function installStorageWatcher() {
    chrome.storage.onChanged.addListener(async (changes, areaName) => {
        if (areaName !== "local") {
            return;
        }

        const settingsChange = changes[STORAGE_KEYS.settings];
        const currentMedia = getCurrentMedia();
        const mediaSettingsChanged = Boolean(
            settingsChange &&
                currentMedia &&
                didMediaEnforcementSettingsChange(
                    normalizeSettings(settingsChange.oldValue),
                    normalizeSettings(settingsChange.newValue),
                    currentMedia,
                ),
        );
        if (settingsChange) {
            const settings = normalizeSettings(settingsChange.newValue);
            applyRuntimeSettings(settings);
        }

        const ledgerChange = changes[STORAGE_KEYS.ledger];
        const currentEntryWasRemoved =
            ledgerChange &&
            currentMedia &&
            currentMedia.key === currentMediaKey &&
            ledgerHasBudgetWindowEntry(ledgerChange.oldValue, currentMedia.videoId) &&
            !ledgerHasBudgetWindowEntry(ledgerChange.newValue, currentMedia.videoId);
        let promptUsageDecreased = false;
        if (ledgerChange && pendingPrompt) {
            const usageSettings = settingsChange
                ? normalizeSettings(settingsChange.newValue)
                : await getSettings();
            const previousUsage = BudgetDomain.getBudgetUsage(
                usageSettings,
                ledgerChange.oldValue,
            );
            const nextUsage = BudgetDomain.getBudgetUsage(
                usageSettings,
                ledgerChange.newValue,
            );
            promptUsageDecreased =
                nextUsage.countUsed < previousUsage.countUsed ||
                nextUsage.watchedSeconds < previousUsage.watchedSeconds;
        }
        const shouldHandleLedgerChange =
            ledgerChange &&
            (promptUsageDecreased ||
                currentEntryWasRemoved ||
                (!pendingPrompt &&
                    (!currentMedia || isHomePage() || isWatchLaterPage())));
        const settingsChanged = Boolean(settingsChange);
        if (settingsChanged || shouldHandleLedgerChange) {
            const promptRequiresRefresh =
                mediaSettingsChanged ||
                currentEntryWasRemoved ||
                promptUsageDecreased;
            await handleRoute({
                cancelActivePrompt: promptRequiresRefresh,
                forceMediaRefresh: promptRequiresRefresh,
                targetMediaKey: currentMedia?.key || null,
                reuseExistingAdmission: shouldReuseExistingAdmission(
                    currentMedia,
                    mediaSettingsChanged,
                ),
            });
        }
    });
}

function didMediaEnforcementSettingsChange(previous, next, media) {
    return (
        previous.enabled !== next.enabled ||
        previous.countBudgetEnabled !== next.countBudgetEnabled ||
        previous.timeBudgetEnabled !== next.timeBudgetEnabled ||
        previous.countLimit !== next.countLimit ||
        previous.timeLimitMinutes !== next.timeLimitMinutes ||
        previous.rewatchPolicy !== next.rewatchPolicy ||
        isLimitLocked(previous) !== isLimitLocked(next) ||
        (media.type === "short" && previous.blockShorts !== next.blockShorts) ||
        Boolean(BudgetDomain.findExemptVideo(previous, media.videoId)) !==
            Boolean(BudgetDomain.findExemptVideo(next, media.videoId))
    );
}

function installRouteWatcher() {
    if (routeTimer) {
        window.clearInterval(routeTimer);
    }

    routeTimer = window.setInterval(async () => {
        const nextRouteKey = BudgetDomain.getYouTubeRouteKey(window.location.href);
        if (nextRouteKey === currentRouteKey) {
            return;
        }

        currentRouteKey = nextRouteKey;
        await handleRoute({ cancelActivePrompt: true });
    }, ROUTE_CHECK_MS);
}

function handleRoute(options = {}) {
    if (
        options.targetMediaKey &&
        getCurrentMedia()?.key !== options.targetMediaKey
    ) {
        return Promise.resolve();
    }
    const hadPrompt = Boolean(activePrompt || pendingPrompt);
    if (options.cancelActivePrompt) {
        routeGeneration += 1;
        activePrompt?.cancel();
    }
    const routeOptions = {
        ...options,
        forceMediaRefresh:
            options.forceMediaRefresh ||
            (options.cancelActivePrompt && hadPrompt),
        routeRequestId: routeGeneration,
    };
    return scheduleRouteRequest(routeOptions, options.cancelActivePrompt);
}

function scheduleRouteRequest(options, waitForCompletion) {
    if (routeRunPromise) {
        if (waitForCompletion || !pendingRouteOptions) {
            pendingRouteOptions = options;
        }
        return waitForCompletion ? routeRunPromise : Promise.resolve();
    }

    routeRunPromise = runRouteRequests(options).finally(() => {
        routeRunPromise = null;
    });
    return routeRunPromise;
}

async function runRouteRequests(initialOptions) {
    let options = initialOptions;
    while (options) {
        pendingRouteOptions = null;
        try {
            await processRoute(options);
        } catch (error) {
            console.error("Attention Budget route failed.", error);
        }
        options = pendingRouteOptions;
    }
}

function shouldReuseExistingAdmission(media, allowTrackedSession) {
    if (!media) {
        return false;
    }

    return (
        (activePrompt?.reason === "time" && activePrompt.mediaKey === media.key) ||
        (allowTrackedSession &&
            !pendingPrompt &&
            Boolean(activeVideoTracker) &&
            media.key === currentMediaKey)
    );
}

function isCurrentRouteRequest(options) {
    return options.routeRequestId === routeGeneration;
}

function isCurrentMediaRoute(media, options) {
    return (
        isCurrentRouteRequest(options) && getCurrentMedia()?.key === media.key
    );
}

async function processRoute(options = {}) {
    const settings = await getSettings();
    if (!isCurrentRouteRequest(options)) {
        return;
    }

    if (!settings.enabled) {
        const media = getCurrentMedia();
        if (media) {
            resumePromptPausedMedia(media);
        }
        clearConsentRetry();
        removeHomeGate();
        removePrompt();
        removeWatchLaterTools();
        await stopVideoTracking(true);
        if (!isCurrentRouteRequest(options)) {
            return;
        }
        currentMediaKey = null;
        return;
    }

    if (hasYouTubeConsentScreen()) {
        removeHomeGate();
        removePrompt();
        removeWatchLaterTools();
        await stopVideoTracking(true);
        if (!isCurrentRouteRequest(options)) {
            return;
        }
        currentMediaKey = null;
        scheduleConsentRetry();
        return;
    }

    clearConsentRetry();

    if (isHomePage() && settings.humanCuration) {
        removePrompt();
        await stopVideoTracking(true);
        if (!isCurrentRouteRequest(options)) {
            return;
        }
        currentMediaKey = null;
        removeWatchLaterTools();
        await renderHomeGate(settings);
        return;
    }

    removeHomeGate();

    if (isWatchLaterPage()) {
        removePrompt();
        await stopVideoTracking(true);
        if (!isCurrentRouteRequest(options)) {
            return;
        }
        currentMediaKey = null;
        await renderWatchLaterTools(settings);
        return;
    }

    removeWatchLaterTools();

    const media = getCurrentMedia();
    if (media) {
        const mediaOptions =
            options.targetMediaKey && options.targetMediaKey !== media.key
                ? {
                      ...options,
                      forceMediaRefresh: false,
                      reuseExistingAdmission: false,
                  }
                : options;
        await handleMediaPage(media, settings, mediaOptions);
        return;
    }

    await stopVideoTracking(true);
    if (!isCurrentRouteRequest(options)) {
        return;
    }
    removePrompt();
    currentMediaKey = null;
}

async function handleMediaPage(media, settings, options = {}) {
    if (!isCurrentMediaRoute(media, options)) {
        return;
    }

    if (media.key === currentMediaKey && !options.forceMediaRefresh) {
        return;
    }

    if (media.key !== currentMediaKey) {
        promptPausedMediaKey = null;
        removePrompt();
        await stopVideoTracking(true);
    }
    if (!isCurrentMediaRoute(media, options)) {
        return;
    }
    currentMediaKey = media.key;

    const ledger = await getLedger();
    if (!isCurrentMediaRoute(media, options)) {
        return;
    }

    if (BudgetDomain.findExemptVideo(settings, media.videoId)) {
        removePrompt();
        await stopVideoTracking(true);
        if (!isCurrentMediaRoute(media, options)) {
            return;
        }
        resumePromptPausedMedia(media);
        return;
    }

    const usage = BudgetDomain.getBudgetUsage(settings, ledger);
    const existingEntry = findBudgetWindowEntry(ledger, media.videoId);
    const budgetEnabled =
        settings.countBudgetEnabled || settings.timeBudgetEnabled;
    const blockedShort = media.type === "short" && settings.blockShorts;

    if (!budgetEnabled && !blockedShort) {
        removePrompt();
        await stopVideoTracking(true);
        if (!isCurrentMediaRoute(media, options)) {
            return;
        }
        resumePromptPausedMedia(media);
        return;
    }

    if (
        existingEntry &&
        !blockedShort &&
        (settings.rewatchPolicy === "once-per-window" ||
            options.reuseExistingAdmission)
    ) {
        await updateEntry(
            existingEntry.id,
            mergeEntryPageUpdates(existingEntry, getEntryPageUpdates(media)),
        );
        if (!isCurrentMediaRoute(media, options)) {
            return;
        }

        let timeOverrideGranted = false;
        if (usage.timeReached) {
            pauseForBudgetPrompt(media);
            const decision = await showVideoPrompt({
                media,
                usage,
                settings,
                reason: "time",
            });
            if (
                decision === PROMPT_CANCELLED ||
                !isCurrentMediaRoute(media, options)
            ) {
                return;
            }
            if (!decision.accepted) {
                promptPausedMediaKey = null;
                chrome.runtime.sendMessage({ type: "close-current-tab" });
                return;
            }
            timeOverrideGranted = true;
        }

        removePrompt();
        await trackVideoProgress(media, existingEntry.id, {
            addedAt: existingEntry.addedAt,
            timeOverrideGranted,
        });
        if (!isCurrentMediaRoute(media, options)) {
            return;
        }
        resumePromptPausedMedia(media);
        return;
    }

    if (options.forceMediaRefresh) {
        await stopVideoTracking(true);
        if (!isCurrentMediaRoute(media, options)) {
            return;
        }
    }
    pauseForBudgetPrompt(media);

    const decision = await showVideoPrompt({
        media,
        usage,
        settings,
        reason: "admission",
        errorMessage: options.promptError,
    });

    if (decision === PROMPT_CANCELLED) {
        return;
    }

    if (!isCurrentMediaRoute(media, options)) {
        return;
    }

    if (decision.exempt) {
        const exemption = await addExemptVideo(media, decision.pin);
        if (!isCurrentMediaRoute(media, options)) {
            return;
        }
        if (exemption?.saved) {
            resumePromptPausedMedia(media);
            return;
        }

        await reopenAdmissionPrompt(
            media,
            formatActionError(
                "This video could not be whitelisted. Try again or close the tab.",
                exemption?.error,
            ),
            (options.retryAttempt || 0) + 1,
            options.routeRequestId,
        );
        return;
    }

    if (!decision.accepted) {
        promptPausedMediaKey = null;
        chrome.runtime.sendMessage({ type: "close-current-tab" });
        return;
    }

    const addResult = await addMediaToLedger(media, {
        allowOverBudget:
            usage.exhausted || (media.type === "short" && settings.blockShorts),
        pin: decision.pin,
    });
    if (!isCurrentMediaRoute(media, options)) {
        return;
    }

    if (!addResult?.added) {
        if (addResult?.exempt) {
            resumePromptPausedMedia(media);
            return;
        }

        await reopenAdmissionPrompt(
            media,
            formatActionError(
                "The video could not be added to your budget. Try again or close the tab.",
                addResult?.error,
            ),
            (options.retryAttempt || 0) + 1,
            options.routeRequestId,
        );
        return;
    }

    await trackVideoProgress(media, addResult.entryId, {
        addedAt: addResult.addedAt,
        timeOverrideGranted: usage.timeReached,
    });
    if (!isCurrentMediaRoute(media, options)) {
        return;
    }
    resumePromptPausedMedia(media);
}

async function renderHomeGate(settings) {
    const renderToken = ++homeGateRenderToken;
    document.documentElement.classList.add("yt-budget-home-gated");

    const ledger = await getLedger();
    if (!isCurrentHomeGateRender(renderToken)) {
        return;
    }

    const latestSettings = await getSettings();
    if (
        !isCurrentHomeGateRender(renderToken) ||
        !latestSettings.enabled ||
        !latestSettings.humanCuration
    ) {
        removeHomeGate();
        return;
    }

    settings = latestSettings;
    const stats = getBudgetStats(ledger, settings);
    const suggestions = getContinueEntries(ledger);

    let gate = document.querySelector(".yt-budget-home-gate");
    const renderSignature = JSON.stringify({
        countSummary: stats.countSummary,
        watchedWindow: formatDuration(stats.watchedWindowSeconds),
        weekCount: stats.weekCount,
        watchedWeek: formatDuration(stats.weekWatchedSeconds),
        hashtagCount: stats.hashtagCount,
        remaining: getBudgetRemainingText(stats),
        suggestions: suggestions.map((entry) => [entry.id, entry.title]),
    });
    if (gate && renderSignature === homeGateRenderSignature) {
        return;
    }
    if (!gate) {
        gate = document.createElement("section");
        gate.className = "yt-budget-home-gate";
        gate.setAttribute("aria-label", "Attention Budget home");
        document.body.appendChild(gate);
    }

    const previousSearchInput = gate.querySelector('input[name="query"]');
    const previousQuery = previousSearchInput?.value || "";
    const searchWasFocused = document.activeElement === previousSearchInput;
    const previousSelectionStart = previousSearchInput?.selectionStart;
    const previousSelectionEnd = previousSearchInput?.selectionEnd;

    replaceWithTrustedMarkup(gate, `
        <div class="yt-budget-home-shell">
            <a class="yt-budget-logo-link" href="https://www.youtube.com/" aria-label="YouTube">
                ${renderYouTubeLogo()}
            </a>
            <p class="yt-budget-modified">Attention Budget for YouTube</p>

            <form class="yt-budget-search" role="search">
                <input type="search" name="query" placeholder="Search" autocomplete="off" autofocus />
                <button type="submit" aria-label="Search">
                    ${renderSearchIcon()}
                </button>
            </form>

            <p class="yt-budget-search-stats">
                Last 24 hours: ${stats.countSummary}. ${formatDuration(stats.watchedWindowSeconds)} watched on budgeted videos.
                Last 7 days: ${stats.weekCount} videos added, ${formatDuration(stats.weekWatchedSeconds)} watched on those videos${stats.hashtagCount ? `, ${stats.hashtagCount} hashtags` : ""}.
            </p>

            <nav class="yt-budget-home-links" aria-label="YouTube navigation">
                <a href="https://www.youtube.com/playlist?list=WL">Watch Later</a>
                <a href="https://www.youtube.com/feed/subscriptions">Subscriptions</a>
                <a href="${escapeAttribute(chrome.runtime.getURL("src/history.html"))}">Budget History</a>
                <a href="https://www.youtube.com/feed/history">YouTube History</a>
            </nav>

            <div class="yt-budget-budget-line" aria-live="polite">
                ${renderBudgetRemaining(stats)}
            </div>

            <aside class="yt-budget-principle">
                <strong>Search first. Recommendations off.</strong>
                <span>YouTube is good at finding things we like. That can be useful, and it can also turn one good video into a long trail of tabs. Attention Budget keeps search, subscriptions, and Watch Later available while removing the home feed.</span>
            </aside>

            ${renderContinueList(suggestions)}
        </div>
    `);

    const searchInput = gate.querySelector('input[name="query"]');
    searchInput.value = previousQuery;
    if (searchWasFocused) {
        searchInput.focus();
        if (
            Number.isInteger(previousSelectionStart) &&
            Number.isInteger(previousSelectionEnd)
        ) {
            searchInput.setSelectionRange(
                previousSelectionStart,
                previousSelectionEnd,
            );
        }
    }
    homeGateRenderSignature = renderSignature;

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

function renderContinueList(entries) {
    if (!entries.length) {
        return `
            <div class="yt-budget-empty">
                Watch Later stays manual. Videos enter the budget only after you approve them.
            </div>
        `;
    }

    return `
        <div class="yt-budget-queue" aria-label="Budget queue">
            <p class="yt-budget-queue-title">Continue from your budget</p>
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

async function renderWatchLaterTools(settings) {
    const renderToken = ++watchLaterRenderToken;
    document.documentElement.classList.add("yt-budget-watch-later-page");

    const host =
        document.querySelector("ytd-playlist-video-list-renderer #contents") ||
        document.querySelector("ytd-playlist-video-list-renderer") ||
        document.querySelector("ytd-browse #primary");

    if (!host) {
        scheduleWatchLaterRetry(settings);
        return;
    }

    clearWatchLaterRetry();
    watchLaterRowsHost = host;

    const ledger = await getLedger();
    if (!isCurrentWatchLaterRender(renderToken) || !host.isConnected) {
        return;
    }

    const latestSettings = await getSettings();
    if (
        !isCurrentWatchLaterRender(renderToken) ||
        !latestSettings.enabled ||
        !isWatchLaterPage()
    ) {
        removeWatchLaterTools();
        return;
    }

    settings = latestSettings;

    let tools = document.querySelector(".yt-budget-watch-later-tools");
    if (!tools) {
        tools = document.createElement("section");
        tools.className = "yt-budget-watch-later-tools";
        tools.setAttribute("aria-label", "Attention Budget Watch Later tools");
        host.prepend(tools);
    }

    const previousSearchInput = tools.querySelector(".yt-budget-watch-later-search");
    const previousQuery = previousSearchInput?.value || "";
    const searchWasFocused = document.activeElement === previousSearchInput;
    const previousSelectionStart = previousSearchInput?.selectionStart;
    const previousSelectionEnd = previousSearchInput?.selectionEnd;
    const stats = getBudgetStats(ledger, settings);
    const renderSignature = getBudgetRemainingText(stats);
    if (tools.childElementCount && renderSignature === watchLaterRenderSignature) {
        return;
    }

    replaceWithTrustedMarkup(tools, `
        <div>
            <p class="yt-budget-tool-title">Watch Later</p>
            <p class="yt-budget-tool-copy">${escapeHtml(renderSignature)}. Search and shuffle use the videos currently loaded on this page.</p>
        </div>
        <div class="yt-budget-watch-later-actions">
            <input type="search" class="yt-budget-watch-later-search" placeholder="Search Watch Later" autocomplete="off" />
            <button type="button" class="yt-budget-watch-later-shuffle">Shuffle</button>
        </div>
    `);

    const input = tools.querySelector(".yt-budget-watch-later-search");
    const shuffle = tools.querySelector(".yt-budget-watch-later-shuffle");
    input.value = previousQuery;
    if (searchWasFocused) {
        input.focus();
        if (
            Number.isInteger(previousSelectionStart) &&
            Number.isInteger(previousSelectionEnd)
        ) {
            input.setSelectionRange(previousSelectionStart, previousSelectionEnd);
        }
    }
    input.addEventListener("input", () => filterWatchLaterRows(input.value));
    shuffle.addEventListener("click", openRandomWatchLaterVideo);
    filterWatchLaterRows(input.value);
    observeWatchLaterRows(host, input);
    watchLaterRenderSignature = renderSignature;
}

function scheduleWatchLaterRetry(settings) {
    clearWatchLaterRetry();
    watchLaterRetryTimer = window.setTimeout(() => {
        renderWatchLaterTools(settings);
    }, WATCH_LATER_RETRY_MS);
}

function clearWatchLaterRetry() {
    if (watchLaterRetryTimer) {
        window.clearTimeout(watchLaterRetryTimer);
        watchLaterRetryTimer = null;
    }
}

function observeWatchLaterRows(host, input) {
    disconnectWatchLaterObserver();
    watchLaterObserver = new MutationObserver(() => {
        filterWatchLaterRows(input.value);
    });
    watchLaterObserver.observe(host, { childList: true, subtree: true });
}

function disconnectWatchLaterObserver() {
    if (watchLaterObserver) {
        watchLaterObserver.disconnect();
        watchLaterObserver = null;
    }
}

function scheduleConsentRetry() {
    clearConsentRetry();
    consentRetryTimer = window.setTimeout(() => {
        handleRoute();
    }, CONSENT_RETRY_MS);
}

function clearConsentRetry() {
    if (consentRetryTimer) {
        window.clearTimeout(consentRetryTimer);
        consentRetryTimer = null;
    }
}

function scheduleLockExpiry(settings) {
    clearLockExpiry();

    const lockedUntil = Date.parse(settings.limitLock?.lockedUntil);
    if (!Number.isFinite(lockedUntil) || lockedUntil <= Date.now()) {
        return;
    }

    lockExpiryTimer = window.setTimeout(async () => {
        applyRuntimeSettings(await getSettings());
        await handleRoute({
            cancelActivePrompt: true,
            forceMediaRefresh: true,
            targetMediaKey: getCurrentMedia()?.key || null,
            reuseExistingAdmission: shouldReuseExistingAdmission(
                getCurrentMedia(),
                true,
            ),
        });
    }, Math.min(lockedUntil - Date.now() + 50, 2_147_483_647));
}

function clearLockExpiry() {
    if (lockExpiryTimer) {
        window.clearTimeout(lockExpiryTimer);
        lockExpiryTimer = null;
    }
}

function filterWatchLaterRows(query) {
    const normalizedQuery = query.trim().toLowerCase();

    getWatchLaterRows().forEach((row) => {
        const title = getRowTitle(row).toLowerCase();
        row.hidden = Boolean(normalizedQuery) && !title.includes(normalizedQuery);
    });
}

function openRandomWatchLaterVideo() {
    const rows = getWatchLaterRows().filter((row) => !row.hidden);
    const links = rows
        .map((row) => row.querySelector("a#video-title, a[href*='/watch']"))
        .filter(Boolean);

    if (!links.length) {
        return;
    }

    const link = links[Math.floor(Math.random() * links.length)];
    window.location.assign(link.href);
}

function getWatchLaterRows() {
    if (!watchLaterRowsHost?.isConnected) {
        return [];
    }

    return [
        ...watchLaterRowsHost.querySelectorAll(
            "ytd-playlist-video-renderer, ytd-playlist-panel-video-renderer",
        ),
    ];
}

function getRowTitle(row) {
    const title =
        row.querySelector("#video-title")?.getAttribute("title") ||
        row.querySelector("#video-title")?.textContent ||
        row.textContent ||
        "";

    return title.trim();
}

function removeHomeGate() {
    homeGateRenderToken += 1;
    document.documentElement.classList.remove("yt-budget-home-gated");
    document.querySelector(".yt-budget-home-gate")?.remove();
    homeGateRenderSignature = null;
}

function isCurrentHomeGateRender(renderToken) {
    return renderToken === homeGateRenderToken && isHomePage();
}

function removeWatchLaterTools() {
    watchLaterRenderToken += 1;
    clearWatchLaterRetry();
    disconnectWatchLaterObserver();
    filterWatchLaterRows("");
    watchLaterRowsHost = null;
    document.documentElement.classList.remove("yt-budget-watch-later-page");
    document.querySelector(".yt-budget-watch-later-tools")?.remove();
    watchLaterRenderSignature = null;
}

function isCurrentWatchLaterRender(renderToken) {
    return renderToken === watchLaterRenderToken && isWatchLaterPage();
}

async function addMediaToLedger(media, authorization = {}) {
    if (!isCurrentMedia(media)) {
        return false;
    }

    const pageUpdates = getEntryPageUpdates(media);
    const response = await sendRuntimeMessage({
        type: "add-media-to-ledger",
        media: {
            type: media.type,
            videoId: media.videoId,
        },
        pageUpdates,
        allowOverBudget: authorization.allowOverBudget === true,
        pin: authorization.pin || "",
    });
    if (!response?.ok) {
        return {
            added: false,
            error: response?.error || "The background service did not respond.",
        };
    }

    return {
        added: Boolean(response.added),
        exempt: response.exempt === true,
        entryId: typeof response.entryId === "string" ? response.entryId : null,
        addedAt: typeof response.addedAt === "string" ? response.addedAt : null,
        reason: typeof response.reason === "string" ? response.reason : null,
    };
}

async function updateEntry(entryId, updates) {
    return sendRuntimeMessage({
        type: "update-entry",
        entryId,
        updates,
    });
}

async function addExemptVideo(media, pin = "") {
    const page = getEntryPageUpdates(media);
    return sendRuntimeMessage({
        type: "add-exempt-video",
        pin,
        video: {
            videoId: media.videoId,
            title: page.title,
            url: page.url,
        },
    });
}

async function reopenAdmissionPrompt(
    media,
    promptError,
    retryAttempt,
    routeRequestId,
) {
    const routeOptions = { routeRequestId };
    if (!isCurrentMediaRoute(media, routeOptions)) {
        return;
    }
    if (retryAttempt > 3) {
        chrome.runtime.sendMessage({ type: "close-current-tab" });
        return;
    }

    const settings = await getSettings();
    if (!isCurrentMediaRoute(media, routeOptions)) {
        return;
    }
    await handleMediaPage(media, settings, {
        forceMediaRefresh: true,
        promptError,
        retryAttempt,
        routeRequestId,
    });
}

function formatActionError(message, error) {
    return error ? `${message} ${error}` : message;
}

async function trackVideoProgress(media, entryId, options = {}) {
    if (!entryId) {
        return;
    }

    await stopVideoTracking(true);
    const trackerGeneration = ++videoTrackerGeneration;

    const attach = async () => {
        if (trackerGeneration !== videoTrackerGeneration) {
            return;
        }

        videoTrackerRetryTimer = null;
        const video = getTrackedVideoElement(media);
        if (!video || media.key !== currentMediaKey) {
            if (
                media.key === currentMediaKey &&
                trackerGeneration === videoTrackerGeneration
            ) {
                videoTrackerRetryTimer = window.setTimeout(attach, 500);
            }
            return;
        }

        let pendingWatchedSeconds = 0;
        let lastMediaTime = Number.isFinite(video.currentTime)
            ? video.currentTime
            : null;
        let lastPlaybackRate = Math.max(Number(video.playbackRate) || 1, 0.1);
        let lastAccumulateAt = performance.now();
        let mediaClockRunning =
            !video.paused && !video.ended && video.readyState >= 3;
        let completed = false;
        let completionPending = false;
        let completionRetryTimer = null;
        let completionRetryCount = 0;
        let detached = false;
        let syncTimer = null;
        let expiryTimer = null;
        let timeGatePending = false;
        let timeOverrideGranted = options.timeOverrideGranted === true;
        let lastEntryPageUpdates = getProgressPageUpdates(media);
        let lastDurationSeconds = Number.isFinite(video.duration)
            ? Math.round(video.duration)
            : null;

        if (!isTrackingCurrentMedia(media, video)) {
            return;
        }

        const accumulate = (allowStopped = false) => {
            const now = performance.now();
            const wallDeltaSeconds = Math.max(0, (now - lastAccumulateAt) / 1000);
            lastAccumulateAt = now;
            const currentMediaTime = Number(video.currentTime);
            if (!Number.isFinite(currentMediaTime)) {
                return;
            }

            if (lastMediaTime === null) {
                lastMediaTime = currentMediaTime;
                return;
            }

            if (
                mediaClockRunning &&
                !video.seeking &&
                (allowStopped || (!video.paused && !video.ended))
            ) {
                const mediaDelta = currentMediaTime - lastMediaTime;
                const maximumExpectedDelta = Math.max(
                    2,
                    wallDeltaSeconds * lastPlaybackRate * 2 + 1,
                );
                if (mediaDelta > 0 && mediaDelta <= maximumExpectedDelta) {
                    pendingWatchedSeconds += mediaDelta / lastPlaybackRate;
                }
            }
            lastMediaTime = currentMediaTime;
        };

        const syncProgress = async (extraUpdates = {}, syncOptions = {}) => {
            const trackingCurrentMedia = isTrackingCurrentMedia(media, video);
            if (!syncOptions.force && !trackingCurrentMedia) {
                return;
            }

            if (trackingCurrentMedia) {
                accumulate();
                lastEntryPageUpdates = getProgressPageUpdates(media);
                lastDurationSeconds = Number.isFinite(video.duration)
                    ? Math.round(video.duration)
                    : lastDurationSeconds;
            }

            const watchedSecondsDelta = Math.floor(pendingWatchedSeconds);
            if (watchedSecondsDelta > 0) {
                pendingWatchedSeconds -= watchedSecondsDelta;
            }

            const response = await updateEntry(
                entryId,
                {
                    ...lastEntryPageUpdates,
                    durationSeconds: lastDurationSeconds,
                    watchedSecondsDelta,
                    lastWatchedAt: new Date().toISOString(),
                    ...extraUpdates,
                },
            );

            if (!response?.ok || !response.updated) {
                pendingWatchedSeconds += watchedSecondsDelta;
                if (
                    response?.reason === "entry-not-found" &&
                    !detached &&
                    isTrackingCurrentMedia(media, video)
                ) {
                    window.setTimeout(
                        () =>
                            handleRoute({
                                cancelActivePrompt: true,
                                forceMediaRefresh: true,
                                targetMediaKey: media.key,
                            }),
                        0,
                    );
                }
                return response;
            }

            if (
                !syncOptions.force &&
                !detached &&
                trackerGeneration === videoTrackerGeneration &&
                isTrackingCurrentMedia(media, video) &&
                response?.ok &&
                response.usage?.timeReached &&
                !timeOverrideGranted &&
                !timeGatePending
            ) {
                timeGatePending = true;
                pauseForBudgetPrompt(media);
                const settings = await getSettings();
                if (
                    detached ||
                    trackerGeneration !== videoTrackerGeneration ||
                    !isTrackingCurrentMedia(media, video)
                ) {
                    return response;
                }
                const decision = await showVideoPrompt({
                    media,
                    usage: response.usage,
                    settings,
                    reason: "time",
                });
                if (
                    decision === PROMPT_CANCELLED ||
                    detached ||
                    trackerGeneration !== videoTrackerGeneration ||
                    !isTrackingCurrentMedia(media, video)
                ) {
                    timeGatePending = false;
                    return response;
                }

                if (decision.accepted) {
                    timeOverrideGranted = true;
                    timeGatePending = false;
                    resumePromptPausedMedia(media);
                    return response;
                }

                chrome.runtime.sendMessage({ type: "close-current-tab" });
                timeGatePending = false;
            }

            return response;
        };

        const markComplete = async () => {
            if (
                detached ||
                trackerGeneration !== videoTrackerGeneration ||
                completed ||
                completionPending ||
                completionRetryTimer
            ) {
                return;
            }

            completionPending = true;
            const response = await syncProgress({
                completedAt: new Date().toISOString(),
            });
            completed = Boolean(
                response?.ok &&
                    (response.updated || response.reason === "entry-not-found"),
            );
            completionPending = false;
            if (
                !detached &&
                trackerGeneration === videoTrackerGeneration &&
                !completed &&
                isTrackingCurrentMedia(media, video) &&
                completionRetryCount < 3
            ) {
                const retryDelay = 1000 * 2 ** completionRetryCount;
                completionRetryCount += 1;
                completionRetryTimer = window.setTimeout(() => {
                    completionRetryTimer = null;
                    if (!detached) {
                        markComplete();
                    }
                }, retryDelay);
            }
        };

        const onPlay = () => {
            lastMediaTime = Number(video.currentTime) || 0;
        };
        const onPlaying = () => {
            lastMediaTime = Number(video.currentTime) || 0;
            mediaClockRunning = true;
        };
        const onPause = () => {
            accumulate(true);
            mediaClockRunning = false;
            syncProgress();
        };
        const onEnded = () => {
            accumulate(true);
            mediaClockRunning = false;
            markComplete();
        };
        const onWaiting = () => {
            accumulate(true);
            mediaClockRunning = false;
        };
        const onSeeking = () => {
            mediaClockRunning = false;
            lastMediaTime = null;
        };
        const onSeeked = () => {
            lastMediaTime = Number(video.currentTime) || 0;
            mediaClockRunning = !video.paused && !video.ended && video.readyState >= 3;
        };
        const onRateChange = () => {
            accumulate(true);
            lastPlaybackRate = Math.max(Number(video.playbackRate) || 1, 0.1);
        };
        const onTimeUpdate = () => {
            accumulate();
            if (
                Number.isFinite(video.duration) &&
                video.duration > 0 &&
                video.currentTime / video.duration >= 0.95
            ) {
                markComplete();
            }
        };

        video.addEventListener("play", onPlay);
        video.addEventListener("playing", onPlaying);
        video.addEventListener("pause", onPause);
        video.addEventListener("ended", onEnded);
        video.addEventListener("waiting", onWaiting);
        video.addEventListener("seeking", onSeeking);
        video.addEventListener("seeked", onSeeked);
        video.addEventListener("ratechange", onRateChange);
        video.addEventListener("timeupdate", onTimeUpdate);
        syncTimer = window.setInterval(() => {
            if (!video.paused && !video.ended) {
                syncProgress();
            }
        }, PROGRESS_SYNC_MS);

        const expiryDelay = BudgetDomain.getBudgetWindowExpiryDelay(options.addedAt);
        if (expiryDelay === null) {
            console.error("Attention Budget could not schedule admission renewal.");
        } else {
            expiryTimer = window.setTimeout(async () => {
                if (!isCurrentMedia(media)) {
                    return;
                }

                await handleRoute({
                    cancelActivePrompt: true,
                    forceMediaRefresh: true,
                    targetMediaKey: media.key,
                });
            }, expiryDelay + 50);
        }

        activeVideoTracker = {
            async detach(forceFinalSync = false) {
                detached = true;
                if (syncTimer) {
                    window.clearInterval(syncTimer);
                }
                if (expiryTimer) {
                    window.clearTimeout(expiryTimer);
                }
                if (completionRetryTimer) {
                    window.clearTimeout(completionRetryTimer);
                    completionRetryTimer = null;
                }
                video.removeEventListener("play", onPlay);
                video.removeEventListener("playing", onPlaying);
                video.removeEventListener("pause", onPause);
                video.removeEventListener("ended", onEnded);
                video.removeEventListener("waiting", onWaiting);
                video.removeEventListener("seeking", onSeeking);
                video.removeEventListener("seeked", onSeeked);
                video.removeEventListener("ratechange", onRateChange);
                video.removeEventListener("timeupdate", onTimeUpdate);
                if (forceFinalSync || (!video.paused && !video.ended)) {
                    await syncProgress({}, { force: forceFinalSync });
                }
            },
        };
    };

    await attach();
}

async function stopVideoTracking(forceFinalSync = false) {
    videoTrackerGeneration += 1;
    if (videoTrackerRetryTimer) {
        window.clearTimeout(videoTrackerRetryTimer);
        videoTrackerRetryTimer = null;
    }

    if (!activeVideoTracker) {
        return;
    }

    const tracker = activeVideoTracker;
    activeVideoTracker = null;
    await tracker.detach(forceFinalSync);
}

function showVideoPrompt({ media, usage, settings, reason, errorMessage = "" }) {
    return new Promise((resolve) => {
        removePrompt();

        const isShort = media.type === "short";
        const shortsBlocked = isShort && settings.blockShorts;
        const locked = isLimitLocked(settings);
        const requiresOverride = reason === "time" || usage.exhausted || shortsBlocked;
        const requiresPin = locked && requiresOverride;
        const title = getPromptTitle({
            isShort,
            reason,
            shortsBlocked,
            usage,
        });
        const meter = getPromptMeter({
            isShort,
            reason,
            settings,
            shortsBlocked,
            usage,
        });

        const promptElement = document.createElement("div");
        pendingPrompt = promptElement;
        promptElement.className = "yt-budget-prompt-backdrop";
        replaceWithTrustedMarkup(promptElement, `
            <section class="yt-budget-prompt" role="dialog" aria-modal="true" aria-labelledby="yt-budget-prompt-title">
                <p class="yt-budget-kicker">Attention Budget</p>
                <h2 id="yt-budget-prompt-title">${escapeHtml(title)}</h2>
                <p class="yt-budget-video-title">${escapeHtml(getVideoTitle())}</p>
                <p class="yt-budget-meter">${escapeHtml(meter)}</p>
                <p class="yt-budget-action-message" aria-live="polite">${escapeHtml(errorMessage)}</p>
                <div class="yt-budget-pin-group" ${requiresPin ? "" : "hidden"}>
                    <label for="yt-budget-accountability-pin">Accountability PIN</label>
                    <input id="yt-budget-accountability-pin" type="password" inputmode="numeric" autocomplete="current-password" placeholder="Enter PIN" />
                    <p class="yt-budget-pin-message" aria-live="polite"></p>
                </div>
                <div class="yt-budget-prompt-actions">
                    <button type="button" class="yt-budget-close-tab">Close tab</button>
                    <button type="button" class="yt-budget-add-video">${requiresOverride ? locked ? "Approve with PIN" : "Continue over budget" : "Add to budget"}</button>
                </div>
                ${reason === "admission" ? '<div class="yt-budget-whitelist"><button type="button" class="yt-budget-exempt-video">Whitelist this video</button><span>For videos you watch often, such as music. Whitelisted videos do not use your budget.</span></div>' : ""}
            </section>
        `);

        let settled = false;
        const finish = (decision) => {
            if (settled) {
                return;
            }

            settled = true;
            document.removeEventListener("keydown", onKeyDown);
            promptElement.remove();
            if (pendingPrompt === promptElement) {
                pendingPrompt = null;
            }
            if (activePrompt?.element === promptElement) {
                activePrompt = null;
            }
            resolve(decision);
        };
        const onKeyDown = (event) => {
            if (event.key === "Escape") {
                finish({ accepted: false, exempt: false, pin: "" });
            }
        };

        activePrompt = {
            element: promptElement,
            mediaKey: media.key,
            reason,
            cancel: () => finish(PROMPT_CANCELLED),
        };

        promptElement
            .querySelector(".yt-budget-close-tab")
            .addEventListener("click", () =>
                finish({ accepted: false, exempt: false, pin: "" }),
            );
        promptElement
            .querySelector(".yt-budget-add-video")
            .addEventListener("click", async () => {
                const pin = await authorizePromptAction({
                    locked,
                    promptElement,
                    requiresPin,
                });
                if (pin === null) {
                    return;
                }

                finish({ accepted: true, exempt: false, pin });
            });
        promptElement
            .querySelector(".yt-budget-exempt-video")
            ?.addEventListener("click", async () => {
                const pin = await authorizePromptAction({
                    locked,
                    promptElement,
                    requiresPin: locked,
                });
                if (pin === null) {
                    return;
                }

                finish({ accepted: false, exempt: true, pin });
            });

        document.addEventListener("keydown", onKeyDown);
        document.body.appendChild(promptElement);
        promptElement
            .querySelector(
                requiresPin
                    ? "#yt-budget-accountability-pin"
                    : ".yt-budget-add-video",
            )
            .focus();
    });
}

async function authorizePromptAction({ locked, promptElement, requiresPin }) {
    if (!locked || !requiresPin) {
        return "";
    }

    const pinGroup = promptElement.querySelector(".yt-budget-pin-group");
    const pinInput = promptElement.querySelector("#yt-budget-accountability-pin");
    const message = promptElement.querySelector(".yt-budget-pin-message");
    pinGroup.hidden = false;
    const pin = pinInput.value.trim();
    if (!pin) {
        message.textContent = "Enter the PIN set by your accountability partner.";
        pinInput.focus();
        return null;
    }

    const response = await sendRuntimeMessage({ type: "verify-pin", pin });
    if (!response?.ok || !response.accepted) {
        message.textContent = "That PIN did not approve this action.";
        pinInput.select();
        return null;
    }

    return pin;
}

function getPromptTitle({ isShort, reason, shortsBlocked, usage }) {
    if (reason === "time" || usage.timeReached) {
        return "Time budget reached";
    }
    if (usage.countReached) {
        return "Video budget reached";
    }
    if (shortsBlocked) {
        return "Shorts are paused";
    }

    return `Add this ${isShort ? "Short" : "video"} to your attention budget?`;
}

function getPromptMeter({ isShort, reason, settings, shortsBlocked, usage }) {
    if (reason === "time" || usage.timeReached) {
        return `${formatDuration(usage.watchedSeconds)} watched in the last 24 hours. Your time budget is ${settings.timeLimitMinutes} minutes.`;
    }
    if (usage.countReached) {
        return `${usage.countUsed} of ${settings.countLimit} videos used in the last 24 hours.`;
    }
    if (shortsBlocked) {
        return "Human curation keeps Shorts out of the default path. Continue only if this one is deliberate.";
    }

    const countCopy = settings.countBudgetEnabled
        ? `This will be ${isShort ? "a Short" : `video ${usage.countUsed + 1}`} of ${settings.countLimit}.`
        : "Video-count budgeting is off.";
    const timeCopy = settings.timeBudgetEnabled
        ? ` ${formatDuration(usage.timeRemainingSeconds)} remains on the time budget.`
        : "";
    return `${countCopy}${timeCopy}`;
}

function removePrompt() {
    if (activePrompt) {
        activePrompt.cancel();
        return;
    }

    pendingPrompt?.remove();
    pendingPrompt = null;
}

function pauseForBudgetPrompt(media) {
    const video = getTrackedVideoElement(media);
    if (video && !video.paused) {
        promptPausedMediaKey = media.key;
    }
    video?.pause();
}

function resumePromptPausedMedia(media) {
    if (promptPausedMediaKey !== media.key) {
        return;
    }

    promptPausedMediaKey = null;
    getTrackedVideoElement(media)?.play().catch(() => {});
}

function isHomePage() {
    return window.location.pathname === "/";
}

function isWatchPage() {
    return window.location.pathname === "/watch";
}

function isShortsPage() {
    return window.location.pathname.startsWith("/shorts/");
}

function isWatchLaterPage() {
    const params = new URLSearchParams(window.location.search);
    return window.location.pathname === "/playlist" && params.get("list") === "WL";
}

function hasYouTubeConsentScreen() {
    if (!document.body) {
        return false;
    }

    if (window.location.hostname.startsWith("consent.")) {
        return true;
    }

    const consentSelectors = [
        "ytd-consent-bump-v2-lightbox",
        "ytd-consent-bump-v2-renderer",
        "ytd-consent-bump-lightbox",
        "ytd-consent-bump-renderer",
    ];
    return consentSelectors.some((selector) => {
        const element = document.querySelector(selector);
        if (!element || element.hidden || element.getAttribute("aria-hidden") === "true") {
            return false;
        }

        if (element.getClientRects().length > 0) {
            return true;
        }

        return [...element.querySelectorAll("*")].some(
            (descendant) => descendant.getClientRects().length > 0,
        );
    });
}

function getCurrentMedia() {
    if (isWatchPage()) {
        const videoId = new URLSearchParams(window.location.search).get("v");
        if (!videoId) {
            return null;
        }

        return {
            key: `watch:${videoId}`,
            type: "video",
            videoId,
        };
    }

    if (isShortsPage()) {
        const videoId = window.location.pathname.split("/").filter(Boolean)[1];
        if (!videoId) {
            return null;
        }

        return {
            key: `short:${videoId}`,
            type: "short",
            videoId,
        };
    }

    return null;
}

function getEntryPageUpdates(media) {
    return {
        mediaType: media.type,
        title: getVideoTitle(),
        url: getMediaUrl(media),
        thumbnailUrl: getThumbnailUrl(media.videoId),
        hashtags: getPageHashtags(),
    };
}

function mergeEntryPageUpdates(entry, updates) {
    return {
        ...updates,
        hashtags: mergeHashtags(entry.hashtags, updates.hashtags),
    };
}

function mergeHashtags(existingTags, nextTags) {
    const merged = [
        ...(Array.isArray(existingTags) ? existingTags : []),
        ...(Array.isArray(nextTags) ? nextTags : []),
    ].filter(Boolean);

    return [...new Set(merged)].slice(0, 12);
}

function getProgressPageUpdates(media) {
    const { hashtags, ...updates } = getEntryPageUpdates(media);
    return updates;
}

function getVideoTitle() {
    const title = document.title
        .replace(/^\(\d+\)\s*/, "")
        .replace(/\s+-\s+YouTube$/, "")
        .trim();

    return title || "Untitled YouTube video";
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

function getPageHashtags() {
    const hashtags = new Set();

    document.querySelectorAll('a[href*="/hashtag/"]').forEach((link) => {
        const label = link.textContent.trim().replace(/^#?/, "#");
        if (label.length > 1) {
            hashtags.add(label.toLowerCase());
        }
    });

    const titleTags = getVideoTitle().match(/#[\p{L}\p{N}_-]+/gu) || [];
    titleTags.forEach((tag) => hashtags.add(tag.toLowerCase()));

    return [...hashtags].slice(0, 12);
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

function normalizeSettings(value) {
    return BudgetDomain.normalizeSettings(value);
}

function isLimitLocked(settings) {
    return BudgetDomain.isLimitLocked(settings);
}

function isTrackingCurrentMedia(media, video) {
    return (
        isCurrentMedia(media) &&
        video.isConnected &&
        getTrackedVideoElement(media) === video
    );
}

function isCurrentMedia(media) {
    return media.key === currentMediaKey && getCurrentMedia()?.key === media.key;
}

function getTrackedVideoElement(media) {
    if (media.type !== "short") {
        return document.querySelector("video");
    }

    return getActiveShortVideoElement(media);
}

function getActiveShortVideoElement(media) {
    const reels = [...document.querySelectorAll("ytd-reel-video-renderer")];
    const activeReel = reels.find(isActiveShortReel);
    const matchingActiveReel = reels.find(
        (reel) => isActiveShortReel(reel) && reelLinksToMedia(reel, media),
    );
    const matchingReel =
        matchingActiveReel ||
        reels.find((reel) => reelLinksToMedia(reel, media)) ||
        activeReel;

    return (
        matchingReel?.querySelector("video") ||
        document.querySelector("ytd-shorts video, ytd-reel-video-renderer video") ||
        null
    );
}

function isActiveShortReel(reel) {
    return (
        reel.hasAttribute("is-active") ||
        reel.getAttribute("aria-hidden") === "false"
    );
}

function reelLinksToMedia(reel, media) {
    return [...reel.querySelectorAll("a[href]")].some(
        (link) => getLinkedVideoId(link.href) === media.videoId,
    );
}

function getLinkedVideoId(href) {
    try {
        const url = new URL(href);
        if (url.pathname.startsWith("/shorts/")) {
            return url.pathname.split("/").filter(Boolean)[1] || null;
        }

        if (url.pathname === "/watch") {
            return url.searchParams.get("v");
        }
    } catch {
        return null;
    }

    return null;
}

function normalizeLedger(value) {
    return BudgetDomain.normalizeLedger(value);
}

function getBudgetWindowEntries(ledger) {
    return BudgetDomain.getBudgetWindowEntries(ledger);
}

function findBudgetWindowEntry(ledger, videoId) {
    return ledger.findLast(
        (entry) => entry.videoId === videoId && isWithinBudgetWindow(entry),
    );
}

function ledgerHasBudgetWindowEntry(ledger, videoId) {
    return Array.isArray(ledger) && Boolean(findBudgetWindowEntry(ledger, videoId));
}

function getContinueEntries(ledger) {
    const budgetWindowEntries = getBudgetWindowEntries(ledger);
    const openBudgetEntries = budgetWindowEntries.filter((entry) => !entry.completedAt);
    const completed = ledger.filter((entry) => entry.completedAt);

    return (openBudgetEntries.length ? openBudgetEntries : completed).slice(-3).reverse();
}

function getBudgetStats(ledger, settings) {
    const budgetWindowEntries = getBudgetWindowEntries(ledger);
    const usage = BudgetDomain.getBudgetUsage(settings, ledger);
    const lastWeekEntries = ledger.filter((entry) => isAddedWithinLastDays(entry, 7));
    const hashtags = new Set(
        lastWeekEntries.flatMap((entry) =>
            Array.isArray(entry.hashtags) ? entry.hashtags : [],
        ),
    );

    return {
        countBudgetEnabled: settings.countBudgetEnabled,
        countUsed: usage.countUsed,
        countLimit: settings.countLimit,
        countRemaining: usage.countRemaining,
        timeBudgetEnabled: settings.timeBudgetEnabled,
        timeLimitMinutes: settings.timeLimitMinutes,
        timeRemainingSeconds: usage.timeRemainingSeconds,
        countSummary: settings.countBudgetEnabled
            ? `${usage.countUsed} of ${settings.countLimit} videos added`
            : "video-count budget off",
        completedWindow: budgetWindowEntries.filter((entry) => entry.completedAt).length,
        watchedWindowSeconds: usage.watchedSeconds,
        weekCount: lastWeekEntries.length,
        weekWatchedSeconds: sumWatchedSeconds(lastWeekEntries),
        hashtagCount: hashtags.size,
    };
}

function isWithinBudgetWindow(entry) {
    return BudgetDomain.isWithinBudgetWindow(entry);
}

function isAddedWithinLastDays(entry, days) {
    const timestamp = Date.parse(entry.addedAt);
    if (!Number.isFinite(timestamp)) {
        return false;
    }

    return Date.now() - timestamp <= days * 24 * 60 * 60 * 1000;
}

function sumWatchedSeconds(entries) {
    return BudgetDomain.sumWatchedSeconds(entries);
}

function formatDuration(totalSeconds) {
    return BudgetDomain.formatDuration(totalSeconds);
}

function renderBudgetRemaining(stats) {
    const parts = getBudgetRemainingParts(stats);
    return parts.primary
        ? `<strong>${escapeHtml(parts.primary)}</strong><span>${escapeHtml(parts.secondary)}</span>`
        : escapeHtml(parts.secondary);
}

function getBudgetRemainingText(stats) {
    const parts = getBudgetRemainingParts(stats);
    return parts.primary ? `${parts.primary} ${parts.secondary}` : parts.secondary;
}

function getBudgetRemainingParts(stats) {
    if (stats.countBudgetEnabled && stats.timeBudgetEnabled) {
        return {
            primary: String(stats.countRemaining),
            secondary: `${stats.countRemaining === 1 ? "video" : "videos"} and ${formatDuration(stats.timeRemainingSeconds)} left in this 24-hour window`,
        };
    }
    if (stats.countBudgetEnabled) {
        return {
            primary: String(stats.countRemaining),
            secondary: `${stats.countRemaining === 1 ? "video" : "videos"} left in this 24-hour window`,
        };
    }
    if (stats.timeBudgetEnabled) {
        return {
            primary: formatDuration(stats.timeRemainingSeconds),
            secondary: "left in this 24-hour window",
        };
    }
    return { primary: "", secondary: "Budgets are off" };
}

function replaceWithTrustedMarkup(target, markup) {
    const parsedBody = new DOMParser().parseFromString(markup, "text/html").body;
    target.replaceChildren(...Array.from(parsedBody.childNodes));
}

function renderYouTubeLogo() {
    return `
        <svg class="yt-budget-youtube-logo" viewBox="0 0 90 20" preserveAspectRatio="xMidYMid meet" focusable="false" aria-hidden="true">
            <g>
                <path d="M27.9727 3.12324C27.6435 1.89323 26.6768 0.926623 25.4468 0.597366C23.2197 0 14.285 0 14.285 0C14.285 0 5.35042 0 3.12323 0.597366C1.89323 0.926623 0.926623 1.89323 0.597366 3.12324C0 5.35042 0 10 0 10C0 10 0 14.6496 0.597366 16.8768C0.926623 18.1068 1.89323 19.0734 3.12323 19.4026C5.35042 20 14.285 20 14.285 20C14.285 20 23.2197 20 25.4468 19.4026C26.6768 19.0734 27.6435 18.1068 27.9727 16.8768C28.5701 14.6496 28.5701 10 28.5701 10C28.5701 10 28.5677 5.35042 27.9727 3.12324Z" fill="#FF0000"></path>
                <path d="M11.4253 14.2854L18.8477 10.0004L11.4253 5.71533V14.2854Z" fill="white"></path>
            </g>
            <g fill="currentColor">
                <path d="M34.6024 13.0036L31.3945 1.41846H34.1932L35.3174 6.6701C35.6043 7.96361 35.8136 9.06662 35.95 9.97913H36.0323C36.1264 9.32532 36.3381 8.22937 36.665 6.68892L37.8291 1.41846H40.6278L37.3799 13.0036V18.561H34.6001V13.0036H34.6024Z"></path>
                <path d="M41.4697 18.1937C40.9053 17.8127 40.5031 17.22 40.2632 16.4157C40.0257 15.6114 39.9058 14.5437 39.9058 13.2078V11.3898C39.9058 10.0422 40.0422 8.95805 40.315 8.14196C40.5878 7.32588 41.0135 6.72851 41.592 6.35457C42.1706 5.98063 42.9302 5.79248 43.871 5.79248C44.7976 5.79248 45.5384 5.98298 46.0981 6.36398C46.6555 6.74497 47.0647 7.34234 47.3234 8.15137C47.5821 8.96275 47.7115 10.0422 47.7115 11.3898V13.2078C47.7115 14.5437 47.5845 15.6161 47.3329 16.4251C47.0812 17.2365 46.672 17.8292 46.1075 18.2031C45.5431 18.5771 44.7764 18.7652 43.8098 18.7652C42.8126 18.7675 42.0342 18.5747 41.4697 18.1937ZM44.6353 16.2323C44.7905 15.8231 44.8705 15.1575 44.8705 14.2309V10.3292C44.8705 9.43077 44.7929 8.77225 44.6353 8.35833C44.4777 7.94206 44.2026 7.7351 43.8074 7.7351C43.4265 7.7351 43.156 7.94206 43.0008 8.35833C42.8432 8.77461 42.7656 9.43077 42.7656 10.3292V14.2309C42.7656 15.1575 42.8408 15.8254 42.9914 16.2323C43.1419 16.6415 43.4123 16.8461 43.8074 16.8461C44.2026 16.8461 44.4777 16.6415 44.6353 16.2323Z"></path>
                <path d="M56.8154 18.5634H54.6094L54.3648 17.03H54.3037C53.7039 18.1871 52.8055 18.7656 51.6061 18.7656C50.7759 18.7656 50.1621 18.4928 49.767 17.9496C49.3719 17.4039 49.1743 16.5526 49.1743 15.3955V6.03751H51.9942V15.2308C51.9942 15.7906 52.0553 16.188 52.1776 16.4256C52.2999 16.6631 52.5045 16.783 52.7914 16.783C53.036 16.783 53.2712 16.7078 53.497 16.5573C53.7228 16.4067 53.8874 16.2162 53.9979 15.9858V6.03516H56.8154V18.5634Z"></path>
                <path d="M64.4755 3.68758H61.6768V18.5629H58.9181V3.68758H56.1194V1.42041H64.4755V3.68758Z"></path>
                <path d="M71.2768 18.5634H69.0708L68.8262 17.03H68.7651C68.1654 18.1871 67.267 18.7656 66.0675 18.7656C65.2373 18.7656 64.6235 18.4928 64.2284 17.9496C63.8333 17.4039 63.6357 16.5526 63.6357 15.3955V6.03751H66.4556V15.2308C66.4556 15.7906 66.5167 16.188 66.639 16.4256C66.7613 16.6631 66.9659 16.783 67.2529 16.783C67.4974 16.783 67.7326 16.7078 67.9584 16.5573C68.1842 16.4067 68.3488 16.2162 68.4593 15.9858V6.03516H71.2768V18.5634Z"></path>
                <path d="M80.609 8.0387C80.4373 7.24849 80.1621 6.67699 79.7812 6.32186C79.4002 5.96674 78.8757 5.79035 78.2078 5.79035C77.6904 5.79035 77.2059 5.93616 76.7567 6.23014C76.3075 6.52412 75.9594 6.90747 75.7148 7.38489H75.6937V0.785645H72.9773V18.5608H75.3056L75.5925 17.3755H75.6537C75.8724 17.7988 76.1993 18.1304 76.6344 18.3774C77.0695 18.622 77.554 18.7443 78.0855 18.7443C79.038 18.7443 79.7412 18.3045 80.1953 17.4272C80.6493 16.5476 80.8756 15.1765 80.8756 13.3092V11.3266C80.8756 9.92722 80.7854 8.82892 80.609 8.0387ZM78.0243 13.1492C78.0243 14.0617 77.9867 14.7767 77.9114 15.2941C77.8362 15.8115 77.7115 16.1808 77.5328 16.3971C77.3564 16.6158 77.1165 16.724 76.8178 16.724C76.585 16.724 76.371 16.6699 76.1734 16.5594C75.9759 16.4512 75.816 16.2866 75.6937 16.0702V8.96062C75.7877 8.6196 75.9524 8.34209 76.1852 8.12337C76.4157 7.90465 76.6697 7.79646 76.9401 7.79646C77.2271 7.79646 77.4481 7.90935 77.6034 8.13278C77.7609 8.35855 77.8691 8.73485 77.9303 9.26636C77.9914 9.79787 78.022 10.5528 78.022 11.5335V13.1492H78.0243Z"></path>
                <path d="M84.8657 13.8712C84.8657 14.6755 84.8892 15.2776 84.9363 15.6798C84.9833 16.0819 85.0821 16.3736 85.2326 16.5594C85.3831 16.7428 85.6136 16.8345 85.9264 16.8345C86.3474 16.8345 86.639 16.6699 86.8022 16.343C86.9654 16.0161 87.0496 15.4705 87.0555 14.7085L89.4886 14.8519C89.5024 14.9601 89.5093 15.1106 89.5093 15.3011C89.5093 16.4582 89.186 17.3237 88.5395 17.8952C87.8929 18.4667 86.9322 18.7536 85.6598 18.7536C84.1158 18.7536 83.0269 18.3185 82.3933 17.446C81.7597 16.5735 81.4429 15.2259 81.4429 13.4008V11.2136C81.4429 9.33452 81.7666 7.96105 82.4141 7.09558C83.0615 6.2301 84.1841 5.79736 85.7829 5.79736C86.9799 5.79736 87.8683 6.0434 88.4429 6.5366C89.0198 7.02755 89.3837 7.74617 89.5345 8.68895C89.6852 9.63172 89.7606 10.8973 89.7606 12.4849V13.8712H84.8657ZM86.8657 10.7136C86.8657 9.82774 86.8304 9.15683 86.7599 8.70548C86.6894 8.25412 86.5524 7.9347 86.3474 7.74617C86.1425 7.55764 85.8571 7.46338 85.495 7.46338C85.0519 7.46338 84.7349 7.59116 84.5439 7.84413C84.3528 8.09709 84.2349 8.50209 84.1885 9.06248C84.1421 9.62286 84.1187 10.3902 84.1187 11.3665V12.1748H86.8657V10.7136Z"></path>
            </g>
        </svg>
    `;
}

function renderSearchIcon() {
    return `
        <svg viewBox="0 0 24 24" focusable="false" aria-hidden="true">
            <path d="M20.87 20.17L15.28 14.58C16.35 13.35 17 11.75 17 10C17 6.13 13.87 3 10 3C6.13 3 3 6.13 3 10C3 13.87 6.13 17 10 17C11.75 17 13.35 16.35 14.58 15.29L20.17 20.88L20.87 20.17ZM10 16C6.69 16 4 13.31 4 10C4 6.69 6.69 4 10 4C13.31 4 16 6.69 16 10C16 13.31 13.31 16 10 16Z"></path>
        </svg>
    `;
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
