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
});
