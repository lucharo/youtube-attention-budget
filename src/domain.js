"use strict";

globalThis.AttentionBudgetDomain = (() => {
    const BUDGET_WINDOW_MS = 24 * 60 * 60 * 1000;
    const STORAGE_KEYS = {
        settings: "ytBudgetSettings",
        ledger: "ytBudgetLedger",
    };
    const DEFAULT_SETTINGS = {
        enabled: true,
        countBudgetEnabled: true,
        countLimit: 10,
        timeBudgetEnabled: false,
        timeLimitMinutes: 30,
        humanCuration: true,
        blockShorts: true,
        rewatchPolicy: "once-per-window",
        exemptVideos: [],
        limitLock: null,
    };

    function normalizeSettings(value) {
        const source = value && typeof value === "object" ? value : {};
        const legacyCountLimit = Object.prototype.hasOwnProperty.call(
            source,
            "dailyLimit",
        )
            ? source.dailyLimit
            : DEFAULT_SETTINGS.countLimit;
        const legacyHumanCuration =
            typeof source.blockHome === "boolean"
                ? source.blockHome
                : DEFAULT_SETTINGS.humanCuration;

        return {
            enabled:
                typeof source.enabled === "boolean"
                    ? source.enabled
                    : DEFAULT_SETTINGS.enabled,
            countBudgetEnabled:
                typeof source.countBudgetEnabled === "boolean"
                    ? source.countBudgetEnabled
                    : DEFAULT_SETTINGS.countBudgetEnabled,
            countLimit: sanitizeCountLimit(source.countLimit ?? legacyCountLimit),
            timeBudgetEnabled:
                typeof source.timeBudgetEnabled === "boolean"
                    ? source.timeBudgetEnabled
                    : DEFAULT_SETTINGS.timeBudgetEnabled,
            timeLimitMinutes: sanitizeTimeLimitMinutes(source.timeLimitMinutes),
            humanCuration:
                typeof source.humanCuration === "boolean"
                    ? source.humanCuration
                    : legacyHumanCuration,
            blockShorts:
                typeof source.blockShorts === "boolean"
                    ? source.blockShorts
                    : DEFAULT_SETTINGS.blockShorts,
            rewatchPolicy:
                source.rewatchPolicy === "every-session"
                    ? "every-session"
                    : DEFAULT_SETTINGS.rewatchPolicy,
            exemptVideos: normalizeExemptVideos(source.exemptVideos),
            limitLock: normalizeLimitLock(source.limitLock),
        };
    }

    function sanitizeCountLimit(value) {
        const numberValue = Number.parseInt(value, 10);
        if (!Number.isFinite(numberValue) || numberValue < 1) {
            return DEFAULT_SETTINGS.countLimit;
        }

        return Math.min(numberValue, 100);
    }

    function sanitizeTimeLimitMinutes(value) {
        const numberValue = Number.parseInt(value, 10);
        if (!Number.isFinite(numberValue) || numberValue < 1) {
            return DEFAULT_SETTINGS.timeLimitMinutes;
        }

        return Math.min(numberValue, 1440);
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

    function normalizeExemptVideos(value) {
        if (!Array.isArray(value)) {
            return [];
        }

        const videos = new Map();
        value.forEach((item) => {
            const source = typeof item === "string" ? { videoId: item } : item;
            if (!source || typeof source.videoId !== "string") {
                return;
            }

            const videoId = source.videoId.trim();
            if (!videoId || videos.has(videoId)) {
                return;
            }

            videos.set(videoId, {
                videoId,
                title:
                    typeof source.title === "string" && source.title.trim()
                        ? source.title.trim()
                        : "Exempt YouTube video",
                url:
                    typeof source.url === "string" && source.url.trim()
                        ? source.url.trim()
                        : `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
                addedAt:
                    typeof source.addedAt === "string"
                        ? source.addedAt
                        : new Date().toISOString(),
            });
        });

        return [...videos.values()].slice(-500);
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
                    typeof entry.addedAt === "string",
            )
            .map((entry) => {
                const watchedSeconds = Number.isFinite(Number(entry.watchedSeconds))
                    ? Math.max(0, Number(entry.watchedSeconds))
                    : 0;

                return {
                    ...entry,
                    id:
                        typeof entry.id === "string"
                            ? entry.id
                            : `${entry.budgetDate || "legacy"}-${entry.videoId}`,
                    budgetDate:
                        typeof entry.budgetDate === "string"
                            ? entry.budgetDate
                            : entry.addedAt.slice(0, 10),
                    mediaType: entry.mediaType === "short" ? "short" : "video",
                    title:
                        typeof entry.title === "string"
                            ? entry.title
                            : "Untitled YouTube video",
                    url:
                        typeof entry.url === "string"
                            ? entry.url
                            : `https://www.youtube.com/watch?v=${encodeURIComponent(entry.videoId)}`,
                    thumbnailUrl:
                        typeof entry.thumbnailUrl === "string"
                            ? entry.thumbnailUrl
                            : getThumbnailUrl(entry.videoId),
                    watchedSeconds,
                    watchEvents: normalizeWatchEvents(entry),
                    watchTimeTracked: entry.watchTimeTracked === true,
                    hashtags: Array.isArray(entry.hashtags) ? entry.hashtags : [],
                };
            });
    }

    function normalizeWatchEvents(entry) {
        const events = Array.isArray(entry.watchEvents)
            ? entry.watchEvents
                  .filter((event) => {
                      const seconds = Number(event?.seconds);
                      return (
                          typeof event?.recordedAt === "string" &&
                          Number.isFinite(Date.parse(event.recordedAt)) &&
                          Number.isFinite(seconds) &&
                          seconds > 0
                      );
                  })
                  .map((event) => ({
                      recordedAt: event.recordedAt,
                      seconds: Number(event.seconds),
                  }))
            : [];
        if (events.length) {
            return events;
        }

        const watchedSeconds = getWatchedSeconds(entry);
        const recordedAt = entry.lastWatchedAt || entry.completedAt || entry.addedAt;
        return watchedSeconds > 0 && Number.isFinite(Date.parse(recordedAt))
            ? [{ recordedAt, seconds: watchedSeconds }]
            : [];
    }

    function isWithinBudgetWindow(entry, now = Date.now()) {
        const timestamp = Date.parse(entry.addedAt);
        return (
            Number.isFinite(timestamp) &&
            now >= timestamp &&
            now - timestamp <= BUDGET_WINDOW_MS
        );
    }

    function getBudgetWindowExpiryDelay(addedAt, now = Date.now()) {
        const timestamp = Date.parse(addedAt);
        if (!Number.isFinite(timestamp)) {
            return null;
        }

        return Math.max(0, timestamp + BUDGET_WINDOW_MS - now);
    }

    function getBudgetWindowEntries(ledger, now = Date.now()) {
        return normalizeLedger(ledger).filter(
            (entry) =>
                entry.budgetExempt !== true && isWithinBudgetWindow(entry, now),
        );
    }

    function isWatchEventWithinWindow(event, now = Date.now()) {
        const timestamp = Date.parse(event?.recordedAt);
        return (
            Number.isFinite(timestamp) &&
            now >= timestamp &&
            now - timestamp <= BUDGET_WINDOW_MS
        );
    }

    function setActiveEntriesBudgetExempt(
        ledger,
        videoId,
        budgetExempt,
        now = Date.now(),
    ) {
        return normalizeLedger(ledger).map((entry) =>
            entry.videoId === videoId && isWithinBudgetWindow(entry, now)
                ? { ...entry, budgetExempt: budgetExempt === true }
                : entry,
        );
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

    function sumWatchedSeconds(entries) {
        return entries.reduce(
            (total, entry) => total + getWatchedSeconds(entry),
            0,
        );
    }

    function getRollingWatchedSeconds(ledger, now = Date.now()) {
        return normalizeLedger(ledger)
            .filter((entry) => entry.budgetExempt !== true)
            .flatMap((entry) => entry.watchEvents)
            .filter((event) => isWatchEventWithinWindow(event, now))
            .reduce((total, event) => total + event.seconds, 0);
    }

    function getBudgetUsage(settingsValue, ledger, now = Date.now()) {
        const settings = normalizeSettings(settingsValue);
        const entries = getBudgetWindowEntries(ledger, now);
        const countUsed = entries.length;
        const watchedSeconds = getRollingWatchedSeconds(ledger, now);
        const timeLimitSeconds = settings.timeLimitMinutes * 60;
        const countReached =
            settings.countBudgetEnabled && countUsed >= settings.countLimit;
        const timeReached =
            settings.timeBudgetEnabled && watchedSeconds >= timeLimitSeconds;

        return {
            entries,
            countUsed,
            countRemaining: settings.countBudgetEnabled
                ? Math.max(settings.countLimit - countUsed, 0)
                : null,
            countReached,
            watchedSeconds,
            timeLimitSeconds,
            timeRemainingSeconds: settings.timeBudgetEnabled
                ? Math.max(timeLimitSeconds - watchedSeconds, 0)
                : null,
            timeReached,
            exhausted: countReached || timeReached,
            exhaustedBy:
                countReached && timeReached
                    ? "count-and-time"
                    : countReached
                      ? "count"
                      : timeReached
                        ? "time"
                        : null,
        };
    }

    function isLimitLocked(settingsValue, now = Date.now()) {
        const settings = normalizeSettings(settingsValue);
        const lockedUntil = Date.parse(settings.limitLock?.lockedUntil);
        return Number.isFinite(lockedUntil) && lockedUntil > now;
    }

    function isWeakeningSettingsChange(currentValue, nextValue) {
        const current = normalizeSettings(currentValue);
        const next = normalizeSettings(nextValue);

        return (
            (current.enabled && !next.enabled) ||
            (current.humanCuration && !next.humanCuration) ||
            (current.blockShorts && !next.blockShorts) ||
            (current.countBudgetEnabled && !next.countBudgetEnabled) ||
            (current.timeBudgetEnabled && !next.timeBudgetEnabled) ||
            (current.countBudgetEnabled && next.countLimit > current.countLimit) ||
            (current.timeBudgetEnabled &&
                next.timeLimitMinutes > current.timeLimitMinutes) ||
            (current.rewatchPolicy === "every-session" &&
                next.rewatchPolicy === "once-per-window")
        );
    }

    function findExemptVideo(settingsValue, videoId) {
        return normalizeSettings(settingsValue).exemptVideos.find(
            (video) => video.videoId === videoId,
        );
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

    function getThumbnailUrl(videoId) {
        return `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/mqdefault.jpg`;
    }

    return {
        BUDGET_WINDOW_MS,
        DEFAULT_SETTINGS,
        STORAGE_KEYS,
        findExemptVideo,
        formatDuration,
        getBudgetWindowExpiryDelay,
        getBudgetUsage,
        getBudgetWindowEntries,
        getRollingWatchedSeconds,
        getThumbnailUrl,
        getWatchedSeconds,
        isLimitLocked,
        isWeakeningSettingsChange,
        isWithinBudgetWindow,
        isWatchEventWithinWindow,
        normalizeExemptVideos,
        normalizeLedger,
        normalizeLimitLock,
        normalizeSettings,
        sanitizeCountLimit,
        sanitizeTimeLimitMinutes,
        setActiveEntriesBudgetExempt,
        sumWatchedSeconds,
    };
})();
