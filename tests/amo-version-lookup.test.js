import { describe, expect, test } from "bun:test";
import { evaluateAmoVersionCommand } from "../scripts/amo-version-command.mjs";
import {
    amoLookupExitCode,
    findAmoVersion,
    RetryableAmoLookupError,
} from "../scripts/amo-version-lookup.mjs";

const options = {
    addonId: "attention-budget@example.com",
    baseUrl: "https://amo.test/api/v5/",
    token: "test-token",
    version: "0.2.0",
};

describe("AMO version lookup", () => {
    test("assigns distinct success, mismatch, and retryable exit codes", () => {
        expect(amoLookupExitCode({ expectation: "present", found: true })).toBe(0);
        expect(amoLookupExitCode({ expectation: "present", found: false })).toBe(3);
        expect(amoLookupExitCode({ expectation: "absent", found: true })).toBe(3);
        expect(amoLookupExitCode({ expectation: "absent", retryable: true })).toBe(4);
    });

    test("finds an exact version", async () => {
        const fetchImpl = queueFetch(json({ results: [{ version: "0.2.0" }], next: null }));
        expect(await findAmoVersion({ ...options, fetchImpl })).toBe(true);
    });

    test("treats a missing version list as empty only when the add-on exists", async () => {
        const fetchImpl = queueFetch(
            new Response(null, { status: 404 }),
            json({ guid: options.addonId }),
        );
        expect(await findAmoVersion({ ...options, fetchImpl })).toBe(false);
    });

    test("treats a later-page 404 as retryable instead of absent", async () => {
        const fetchImpl = queueFetch(
            json({ results: [], next: "?page=2" }),
            new Response(null, { status: 404 }),
        );
        await expect(findAmoVersion({ ...options, fetchImpl })).rejects.toBeInstanceOf(
            RetryableAmoLookupError,
        );
    });

    test("fails closed when the fallback add-on GUID does not match", async () => {
        const fetchImpl = queueFetch(
            new Response(null, { status: 404 }),
            json({ guid: "different@example.com" }),
        );
        await expect(findAmoVersion({ ...options, fetchImpl })).rejects.toThrow("did not match");
    });

    test("fails closed when neither the version list nor add-on identity is visible", async () => {
        const fetchImpl = queueFetch(
            new Response(null, { status: 404 }),
            new Response(null, { status: 404 }),
        );
        await expect(findAmoVersion({ ...options, fetchImpl })).rejects.toThrow(
            "identity could not be confirmed",
        );
    });

    test("classifies rate limits as retryable", async () => {
        const fetchImpl = queueFetch(new Response(null, { status: 429 }));
        await expect(findAmoVersion({ ...options, fetchImpl })).rejects.toBeInstanceOf(
            RetryableAmoLookupError,
        );
    });

    test("classifies server errors as retryable", async () => {
        const fetchImpl = queueFetch(new Response(null, { status: 503 }));
        await expect(findAmoVersion({ ...options, fetchImpl })).rejects.toBeInstanceOf(
            RetryableAmoLookupError,
        );
    });

    test("classifies authentication errors as fatal", async () => {
        const fetchImpl = queueFetch(new Response(null, { status: 403 }));
        let caught;
        try {
            await findAmoVersion({ ...options, fetchImpl });
        } catch (error) {
            caught = error;
        }
        expect(caught).toBeInstanceOf(Error);
        expect(caught).not.toBeInstanceOf(RetryableAmoLookupError);
        expect(caught.message).toContain("HTTP 403");
    });

    test("rejects cross-origin pagination", async () => {
        const fetchImpl = queueFetch(
            json({ results: [], next: "https://attacker.test/next" }),
        );
        await expect(findAmoVersion({ ...options, fetchImpl })).rejects.toThrow("cross-origin");
    });

    test("rejects pagination cycles", async () => {
        const firstPage =
            "https://amo.test/api/v5/addons/addon/attention-budget%40example.com/versions/?page_size=50";
        const fetchImpl = queueFetch(json({ results: [], next: firstPage }));
        await expect(findAmoVersion({ ...options, fetchImpl })).rejects.toThrow("cycle");
    });

    test("caps pagination", async () => {
        let calls = 0;
        const fetchImpl = queueFetch(json({ results: [], next: "?page=2" }));
        await expect(
            findAmoVersion({
                ...options,
                fetchImpl: async (...args) => {
                    calls += 1;
                    return fetchImpl(...args);
                },
                maxPages: 1,
            }),
        ).rejects.toThrow("exceeded 1 pages");
        expect(calls).toBe(1);
    });

    test("rejects invalid successful response shapes", async () => {
        const fetchImpl = queueFetch(json({ next: null }));
        await expect(findAmoVersion({ ...options, fetchImpl })).rejects.toThrow(
            "invalid response",
        );
    });
});

describe("AMO version command", () => {
    test("returns 3 when the expected version is not visible", async () => {
        const result = await evaluateAmoVersionCommand({
            ...options,
            expectation: "present",
            lookup: async () => false,
        });
        expect(result.exitCode).toBe(3);
    });

    test("returns 4 for a retryable AMO response", async () => {
        const result = await evaluateAmoVersionCommand({
            ...options,
            expectation: "present",
            lookup: async () => {
                throw new RetryableAmoLookupError("retry");
            },
        });
        expect(result.exitCode).toBe(4);
    });

    test("returns 1 when required configuration is missing", async () => {
        const result = await evaluateAmoVersionCommand({ expectation: "present" });
        expect(result.exitCode).toBe(1);
    });
});

function json(value) {
    return new Response(JSON.stringify(value), {
        headers: { "Content-Type": "application/json" },
        status: 200,
    });
}

function queueFetch(...responses) {
    return async () => {
        const response = responses.shift();
        if (!response) {
            throw new Error("Unexpected fetch call.");
        }
        return response;
    };
}
