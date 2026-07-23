import { describe, expect, test } from "bun:test";
import "../src/domain.js";

const domain = globalThis.AttentionBudgetDomain;
const NOW = Date.parse("2026-07-11T12:00:00.000Z");

function entry(overrides = {}) {
    return {
        id: "entry-1",
        videoId: "video-1",
        budgetDate: "2026-07-11",
        addedAt: "2026-07-11T11:00:00.000Z",
        watchedSeconds: 0,
        ...overrides,
    };
}

describe("normalizeSettings", () => {
    test("migrates the original daily limit and home-block settings", () => {
        expect(
            domain.normalizeSettings({ dailyLimit: 7, blockHome: false }),
        ).toEqual({
            enabled: true,
            countBudgetEnabled: true,
            countLimit: 7,
            timeBudgetEnabled: false,
            timeLimitMinutes: 30,
            humanCuration: false,
            blockShorts: true,
            rewatchPolicy: "once-per-window",
            exemptVideos: [],
            limitLock: null,
        });
    });

    test("uses the browser extension control instead of a stored enabled flag", () => {
        expect(domain.normalizeSettings({ enabled: false }).enabled).toBe(true);
    });
});

describe("completion retry policy", () => {
    test("stops scheduling retries after the third failed retry", () => {
        expect([0, 1, 2, 3].map(domain.getCompletionRetryDelay)).toEqual([
            1000,
            2000,
            4000,
            null,
        ]);
        expect(domain.getCompletionRetryDelay(-1)).toBeNull();
    });
});

describe("getBudgetUsage", () => {
    test("exhausts an enabled count budget", () => {
        expect(
            domain.getBudgetUsage(
                { countBudgetEnabled: true, countLimit: 1 },
                [entry()],
                NOW,
            ),
        ).toMatchObject({
            countUsed: 1,
            countRemaining: 0,
            countReached: true,
            timeReached: false,
            exhausted: true,
            exhaustedBy: "count",
        });
    });

    test("exhausts an enabled time budget using actual watched seconds", () => {
        expect(
            domain.getBudgetUsage(
                {
                    countBudgetEnabled: false,
                    timeBudgetEnabled: true,
                    timeLimitMinutes: 30,
                },
                [
                    entry({
                        watchedSeconds: 1800,
                        watchEvents: [
                            {
                                recordedAt: "2026-07-11T11:00:00.000Z",
                                seconds: 1800,
                            },
                        ],
                    }),
                ],
                NOW,
            ),
        ).toMatchObject({
            countReached: false,
            watchedSeconds: 1800,
            timeRemainingSeconds: 0,
            timeReached: true,
            exhausted: true,
            exhaustedBy: "time",
        });
    });

    test("reports both constraints when both budgets are exhausted", () => {
        expect(
            domain.getBudgetUsage(
                {
                    countBudgetEnabled: true,
                    countLimit: 1,
                    timeBudgetEnabled: true,
                    timeLimitMinutes: 1,
                },
                [
                    entry({
                        watchedSeconds: 60,
                        watchEvents: [
                            {
                                recordedAt: "2026-07-11T11:00:00.000Z",
                                seconds: 60,
                            },
                        ],
                    }),
                ],
                NOW,
            ),
        ).toMatchObject({
            countReached: true,
            timeReached: true,
            exhaustedBy: "count-and-time",
        });
    });

    test("excludes entries outside the rolling 24-hour window", () => {
        expect(
            domain.getBudgetUsage(
                { countBudgetEnabled: true, countLimit: 1 },
                [entry({ addedAt: "2026-07-10T11:59:59.000Z" })],
                NOW,
            ),
        ).toMatchObject({
            countUsed: 0,
            countReached: false,
            exhausted: false,
        });
    });

    test("excludes exempted history entries from active usage", () => {
        expect(
            domain.getBudgetUsage(
                { countBudgetEnabled: true, countLimit: 1 },
                [entry({ budgetExempt: true, watchedSeconds: 120 })],
                NOW,
            ),
        ).toMatchObject({
            countUsed: 0,
            watchedSeconds: 0,
            exhausted: false,
        });
    });

    test("keeps recent watch time after its admission leaves the count window", () => {
        expect(
            domain.getBudgetUsage(
                { countBudgetEnabled: true, timeBudgetEnabled: true },
                [
                    entry({
                        addedAt: "2026-07-10T11:00:00.000Z",
                        watchedSeconds: 120,
                        lastWatchedAt: "2026-07-11T11:30:00.000Z",
                        watchEvents: [
                            {
                                recordedAt: "2026-07-11T11:30:00.000Z",
                                seconds: 120,
                            },
                        ],
                    }),
                ],
                NOW,
            ),
        ).toMatchObject({ countUsed: 0, watchedSeconds: 120 });
    });

    test("drops watch increments only when the increments leave the window", () => {
        expect(
            domain.getBudgetUsage(
                { timeBudgetEnabled: true },
                [
                    entry({
                        watchEvents: [
                            {
                                recordedAt: "2026-07-10T11:59:59.000Z",
                                seconds: 60,
                            },
                            {
                                recordedAt: "2026-07-11T11:30:00.000Z",
                                seconds: 30,
                            },
                        ],
                    }),
                ],
                NOW,
            ),
        ).toMatchObject({ watchedSeconds: 30 });
    });

    test("does not charge unverifiable legacy totals to the current window", () => {
        expect(
            domain.getBudgetUsage(
                { timeBudgetEnabled: true },
                [entry({ watchedSeconds: 7200, lastWatchedAt: new Date(NOW).toISOString() })],
                NOW,
            ).watchedSeconds,
        ).toBe(0);
    });

    test("excludes current whitelist ids even on older admissions", () => {
        expect(
            domain.getBudgetUsage(
                {
                    timeBudgetEnabled: true,
                    exemptVideos: [{ videoId: "video-1" }],
                },
                [
                    entry({
                        addedAt: "2026-07-10T11:00:00.000Z",
                        watchEvents: [
                            {
                                recordedAt: "2026-07-11T11:30:00.000Z",
                                seconds: 120,
                            },
                        ],
                    }),
                ],
                NOW,
            ).watchedSeconds,
        ).toBe(0);
    });
});

describe("rolling window expiry", () => {
    test("returns the remaining delay and clamps expired entries to zero", () => {
        expect(
            domain.getBudgetWindowExpiryDelay(
                "2026-07-11T11:00:00.000Z",
                NOW,
            ),
        ).toBe(23 * 60 * 60 * 1000);
        expect(
            domain.getBudgetWindowExpiryDelay(
                "2026-07-10T11:00:00.000Z",
                NOW,
            ),
        ).toBe(0);
        expect(domain.getBudgetWindowExpiryDelay("invalid", NOW)).toBeNull();
    });
});

describe("watch event storage", () => {
    test("coalesces nearby increments and prunes expired events", () => {
        const events = domain.appendWatchEvent(
            [
                {
                    recordedAt: "2026-07-10T11:59:59.000Z",
                    seconds: 30,
                },
                {
                    recordedAt: "2026-07-11T11:59:30.000Z",
                    seconds: 10,
                },
            ],
            "2026-07-11T11:59:55.000Z",
            5,
            NOW,
        );

        expect(events).toEqual([
            {
                recordedAt: "2026-07-11T11:59:55.000Z",
                seconds: 15,
            },
        ]);
    });

    test("starts a new bucket and ignores invalid increments", () => {
        const existing = [
            {
                recordedAt: "2026-07-11T11:58:30.000Z",
                seconds: 10,
            },
        ];
        const appended = domain.appendWatchEvent(
            existing,
            "2026-07-11T11:59:05.000Z",
            5,
            NOW,
        );

        expect(appended).toHaveLength(2);
        expect(domain.appendWatchEvent(existing, "invalid", 5, NOW)).toEqual(
            existing,
        );
        expect(
            domain.appendWatchEvent(existing, "2026-07-11T11:59:05.000Z", 0, NOW),
        ).toEqual(existing);
    });

    test("prunes expired events across the ledger", () => {
        const pruned = domain.pruneLedgerWatchEvents(
            [
                entry({
                    watchEvents: [
                        {
                            recordedAt: "2026-07-10T11:59:59.000Z",
                            seconds: 10,
                        },
                        {
                            recordedAt: "2026-07-11T11:59:00.000Z",
                            seconds: 5,
                        },
                    ],
                }),
            ],
            NOW,
        );

        expect(pruned[0].watchEvents).toEqual([
            {
                recordedAt: "2026-07-11T11:59:00.000Z",
                seconds: 5,
            },
        ]);
    });
});

describe("clearActiveBudgetWindow", () => {
    test("removes active admissions and recent watch events from retained history", () => {
        const cleared = domain.clearActiveBudgetWindow(
            [
                entry(),
                entry({
                    id: "expired-entry",
                    addedAt: "2026-07-10T11:00:00.000Z",
                    watchedSeconds: 180,
                    watchEvents: [
                        {
                            recordedAt: "2026-07-10T11:30:00.000Z",
                            seconds: 60,
                        },
                        {
                            recordedAt: "2026-07-11T11:30:00.000Z",
                            seconds: 120,
                        },
                    ],
                }),
            ],
            NOW,
        );

        expect(cleared).toHaveLength(1);
        expect(cleared[0].id).toBe("expired-entry");
        expect(cleared[0].watchEvents).toEqual([]);
        expect(
            domain.getBudgetUsage({ timeBudgetEnabled: true }, cleared, NOW)
                .watchedSeconds,
        ).toBe(0);
    });

    test("does not recreate explicitly cleared watch events from totals", () => {
        expect(
            domain.normalizeLedger([
                entry({ watchedSeconds: 120, watchEvents: [] }),
            ])[0].watchEvents,
        ).toEqual([]);
    });
});

describe("strict-mode weakening", () => {
    const weakeningChanges = [
        [{ humanCuration: true }, { humanCuration: false }],
        [{ blockShorts: true }, { blockShorts: false }],
        [
            { countBudgetEnabled: true },
            { countBudgetEnabled: false },
        ],
        [
            { timeBudgetEnabled: true },
            { timeBudgetEnabled: false },
        ],
        [
            { timeBudgetEnabled: true, timeLimitMinutes: 30 },
            { timeBudgetEnabled: true, timeLimitMinutes: 31 },
        ],
        [
            { rewatchPolicy: "every-session" },
            { rewatchPolicy: "once-per-window" },
        ],
    ];

    test.each(weakeningChanges)("protects every weakening settings clause", (current, next) => {
        expect(domain.isWeakeningSettingsChange(current, next)).toBe(true);
    });

    test("treats raising an enabled limit as weakening", () => {
        expect(
            domain.isWeakeningSettingsChange(
                { countBudgetEnabled: true, countLimit: 5 },
                { countBudgetEnabled: true, countLimit: 6 },
            ),
        ).toBe(true);
    });

    test("allows lowering an enabled limit without weakening protection", () => {
        expect(
            domain.isWeakeningSettingsChange(
                { countBudgetEnabled: true, countLimit: 5 },
                { countBudgetEnabled: true, countLimit: 4 },
            ),
        ).toBe(false);
    });

    test("allows changing repeat videos to the stricter every-session policy", () => {
        expect(
            domain.isWeakeningSettingsChange(
                { rewatchPolicy: "once-per-window" },
                { rewatchPolicy: "every-session" },
            ),
        ).toBe(false);
    });
});

describe("settings bounds and locks", () => {
    test("clamps count and time limits", () => {
        expect(domain.sanitizeCountLimit(101)).toBe(100);
        expect(domain.sanitizeCountLimit(0)).toBe(10);
        expect(domain.sanitizeTimeLimitMinutes(1441)).toBe(1440);
        expect(domain.sanitizeTimeLimitMinutes(0)).toBe(30);
        expect(domain.sanitizeTimeLimitMinutes("invalid")).toBe(30);
    });

    test("rejects malformed locks and detects active locks", () => {
        expect(domain.normalizeLimitLock({ pinHash: "missing-fields" })).toBeNull();
        const settings = {
            limitLock: {
                salt: "salt",
                pinHash: "hash",
                createdAt: "2026-07-11T11:00:00.000Z",
                lockedUntil: "2026-07-11T13:00:00.000Z",
            },
        };
        expect(domain.isLimitLocked(settings, NOW)).toBe(true);
        expect(domain.isLimitLocked(settings, Date.parse("2026-07-11T13:00:00.000Z"))).toBe(
            false,
        );
    });
});

describe("video exemptions", () => {
    test("normalizes legacy ids and removes duplicates", () => {
        expect(
            domain.normalizeExemptVideos([
                "video-1",
                { videoId: "video-1", title: "Duplicate" },
                { videoId: "video-2", title: "Music" },
            ]),
        ).toMatchObject([
            { videoId: "video-1", title: "Exempt YouTube video" },
            { videoId: "video-2", title: "Music" },
        ]);
    });

    test("does not silently discard large whitelists", () => {
        const videos = Array.from({ length: 501 }, (_, index) => ({
            videoId: `video-${index}`,
            title: `Video ${index}`,
        }));

        expect(domain.normalizeExemptVideos(videos)).toHaveLength(501);
    });

    test("removing an exemption restores active entries to budget usage", () => {
        const exemptLedger = [
            entry({ budgetExempt: true, watchedSeconds: 120 }),
            entry({
                id: "expired-entry",
                addedAt: "2026-07-10T11:59:59.000Z",
                budgetExempt: true,
            }),
        ];

        const restored = domain.setActiveEntriesBudgetExempt(
            exemptLedger,
            "video-1",
            false,
            NOW,
        );

        expect(restored[0].budgetExempt).toBe(false);
        expect(restored[1].budgetExempt).toBe(true);
        expect(
            domain.getBudgetUsage(
                { countBudgetEnabled: true, countLimit: 1 },
                restored,
                NOW,
            ),
        ).toMatchObject({ countUsed: 1, exhausted: true });
    });

    test("adding an exemption marks only active matching entries", () => {
        const ledger = [
            entry(),
            entry({ id: "other-video", videoId: "video-2" }),
            entry({
                id: "expired-entry",
                addedAt: "2026-07-10T11:59:59.000Z",
            }),
        ];

        const exempted = domain.setActiveEntriesBudgetExempt(
            ledger,
            "video-1",
            true,
            NOW,
        );

        expect(exempted.map((item) => item.budgetExempt)).toEqual([
            true,
            undefined,
            undefined,
        ]);
        expect(
            domain.setActiveEntriesBudgetExempt([entry()], "video-1", "yes", NOW)[0]
                .budgetExempt,
        ).toBe(false);
    });
});

describe("YouTube route identity", () => {
    test("parses media metadata from the same route identity", () => {
        expect(
            domain.parseYouTubeRoute(
                "https://www.youtube.com/watch?v=video-1&t=90",
            ),
        ).toEqual({
            key: "watch:video-1",
            pageType: "media",
            media: {
                key: "watch:video-1",
                type: "video",
                videoId: "video-1",
            },
        });
    });

    test("parses Shorts metadata for Shorts-specific enforcement", () => {
        expect(
            domain.parseYouTubeRoute(
                "https://www.youtube.com/shorts/short-1?feature=share",
            ),
        ).toEqual({
            key: "short:short-1",
            pageType: "media",
            media: {
                key: "short:short-1",
                type: "short",
                videoId: "short-1",
            },
        });
    });

    test("returns no media for watch and Shorts routes without ids", () => {
        expect(
            [
                "https://www.youtube.com/watch",
                "https://www.youtube.com/shorts/",
            ].map((url) => domain.parseYouTubeRoute(url)),
        ).toEqual([
            { key: "watch", pageType: "other", media: null },
            { key: "shorts", pageType: "other", media: null },
        ]);
    });

    test("returns an unknown non-media route for malformed URLs", () => {
        expect(domain.parseYouTubeRoute("http://[")).toEqual({
            key: "unknown",
            pageType: "other",
            media: null,
        });
    });

    test("treats timestamp playlist and fragment changes as the same video route", () => {
        expect(
            [
                "https://www.youtube.com/watch?v=video-1",
                "https://www.youtube.com/watch?v=video-1&t=90&list=PL123#chapter",
            ].map((url) => domain.parseYouTubeRoute(url).key),
        ).toEqual(["watch:video-1", "watch:video-1"]);
    });

    test("distinguishes different videos and Shorts", () => {
        expect(
            [
                "https://www.youtube.com/watch?v=video-1",
                "https://www.youtube.com/watch?v=video-2",
                "https://www.youtube.com/shorts/short-1?feature=share",
            ].map((url) => domain.parseYouTubeRoute(url).key),
        ).toEqual(["watch:video-1", "watch:video-2", "short:short-1"]);
    });

    test("identifies deliberate non-video destinations", () => {
        expect(
            [
                "https://www.youtube.com/",
                "https://www.youtube.com/playlist?list=WL",
                "https://www.youtube.com/feed/subscriptions",
            ].map((url) => domain.parseYouTubeRoute(url).key),
        ).toEqual(["home", "watch-later", "/feed/subscriptions"]);
    });
});

describe("route request coordination", () => {
    const pending = { routeRequestId: 1 };
    const incoming = { routeRequestId: 2 };

    test("lets a cancelling request replace pending work", () => {
        expect(
            domain.selectPendingRouteOptions(pending, incoming, true),
        ).toEqual(incoming);
    });

    test("keeps the first pending non-cancelling request", () => {
        expect(
            domain.selectPendingRouteOptions(pending, incoming, false),
        ).toEqual(pending);
    });

    test("uses an incoming non-cancelling request when none is pending", () => {
        expect(
            domain.selectPendingRouteOptions(null, incoming, false),
        ).toEqual(incoming);
    });

    test("preserves an explicit media refresh", () => {
        expect(
            domain.shouldForceMediaRefresh(
                { cancelActivePrompt: false, forceMediaRefresh: true },
                false,
            ),
        ).toBe(true);
    });

    test("forces a refresh when cancellation removes a prompt", () => {
        expect(
            domain.shouldForceMediaRefresh(
                { cancelActivePrompt: true, forceMediaRefresh: false },
                true,
            ),
        ).toBe(true);
    });

    test("does not refresh a prompt-free cancelling route", () => {
        expect(
            domain.shouldForceMediaRefresh(
                { cancelActivePrompt: true, forceMediaRefresh: false },
                false,
            ),
        ).toBe(false);
    });

    test("reuses a matching time prompt admission", () => {
        expect(
            domain.shouldReuseExistingAdmission(
                {
                    activePromptMediaKey: "watch:video-1",
                    activePromptReason: "time",
                    currentMediaKey: "watch:video-1",
                    hasActiveVideoTracker: true,
                    hasPendingPrompt: true,
                },
                "watch:video-1",
                false,
            ),
        ).toBe(true);
    });

    test("reuses only the matching active tracked session", () => {
        const state = {
            activePromptMediaKey: null,
            activePromptReason: null,
            currentMediaKey: "watch:video-1",
            hasActiveVideoTracker: true,
            hasPendingPrompt: false,
        };

        expect([
            domain.shouldReuseExistingAdmission(
                state,
                "watch:video-1",
                true,
            ),
            domain.shouldReuseExistingAdmission(
                state,
                "watch:video-2",
                true,
            ),
            domain.shouldReuseExistingAdmission(
                { ...state, hasPendingPrompt: true },
                "watch:video-1",
                true,
            ),
            domain.shouldReuseExistingAdmission(
                state,
                "watch:video-1",
                false,
            ),
        ]).toEqual([true, false, false, false]);
    });

    test("does not reuse an admission without a media key", () => {
        expect(
            domain.shouldReuseExistingAdmission(
                {
                    activePromptMediaKey: null,
                    activePromptReason: null,
                    currentMediaKey: null,
                    hasActiveVideoTracker: true,
                    hasPendingPrompt: false,
                },
                null,
                true,
            ),
        ).toBe(false);
    });
});
