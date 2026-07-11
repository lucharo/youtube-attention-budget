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
                [entry({ watchedSeconds: 1800 })],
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
                [entry({ watchedSeconds: 60 })],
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

describe("strict-mode weakening", () => {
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
