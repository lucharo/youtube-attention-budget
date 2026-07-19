import { expect, test } from "bun:test";

import "../src/domain.js";

const { STORAGE_KEYS } = globalThis.AttentionBudgetDomain;
const storage = {
    [STORAGE_KEYS.settings]: {
        countBudgetEnabled: true,
        countLimit: 10,
        rewatchPolicy: "every-session",
    },
    [STORAGE_KEYS.ledger]: [],
};
let messageListener;

globalThis.chrome = {
    runtime: {
        lastError: null,
        getURL: (path) => path,
        onMessage: {
            addListener(listener) {
                messageListener = listener;
            },
        },
    },
    storage: {
        local: {
            get(keys, callback) {
                const requestedKeys = Array.isArray(keys) ? keys : [keys];
                callback(
                    Object.fromEntries(
                        requestedKeys.map((key) => [key, storage[key]]),
                    ),
                );
            },
            set(values, callback) {
                Object.assign(storage, structuredClone(values));
                callback();
            },
        },
    },
    tabs: { remove() {} },
};

await import("../src/background.js?background-messaging-test");

function dispatchMessage(message) {
    return new Promise((resolve) => {
        expect(messageListener(message, {}, resolve)).toBe(true);
    });
}

test("deduplicates a retried admission request even when every session counts", async () => {
    const message = {
        type: "add-media-to-ledger",
        requestId: "request-1",
        media: { type: "video", videoId: "video-1" },
        pageUpdates: {
            title: "Video 1",
            url: "https://www.youtube.com/watch?v=video-1",
        },
    };

    const firstResponse = await dispatchMessage(message);
    const secondResponse = await dispatchMessage(message);

    expect({
        firstResponse,
        secondResponse,
        ledgerLength: storage[STORAGE_KEYS.ledger].length,
    }).toMatchObject({
        firstResponse: { ok: true, added: true, reused: false },
        secondResponse: { ok: true, added: true, reused: true },
        ledgerLength: 1,
    });
});
