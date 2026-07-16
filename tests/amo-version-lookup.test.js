import { describe, expect, test } from "bun:test";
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

    test("classifies rate limits and server errors as retryable", async () => {
        for (const status of [429, 503]) {
            const fetchImpl = queueFetch(new Response(null, { status }));
            await expect(findAmoVersion({ ...options, fetchImpl })).rejects.toBeInstanceOf(
                RetryableAmoLookupError,
            );
        }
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
        const fetchImpl = queueFetch(json({ results: [], next: "?page=2" }));
        await expect(findAmoVersion({ ...options, fetchImpl, maxPages: 1 })).rejects.toThrow(
            "exceeded 1 pages",
        );
    });

    test("rejects invalid successful response shapes", async () => {
        const fetchImpl = queueFetch(json({ next: null }));
        await expect(findAmoVersion({ ...options, fetchImpl })).rejects.toThrow(
            "invalid response",
        );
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
