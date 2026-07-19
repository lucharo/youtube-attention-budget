import { afterEach, describe, expect, test } from "bun:test";

import "../src/runtime-messaging.js";

const originalChrome = globalThis.chrome;
const runtimeMessaging = globalThis.AttentionBudgetRuntimeMessaging;

afterEach(() => {
    globalThis.chrome = originalChrome;
});

describe("runtime messaging", () => {
    test("returns a successful response without retrying", async () => {
        const messages = [];
        globalThis.chrome = {
            runtime: {
                lastError: null,
                sendMessage(message, callback) {
                    messages.push(message);
                    callback({ ok: true, added: true });
                },
            },
        };

        const message = { type: "add-media-to-ledger" };
        const response = await runtimeMessaging.sendMessage(message, {
            retryOnDisconnect: true,
        });

        expect({ messages, response }).toEqual({
            messages: [message],
            response: { ok: true, added: true },
        });
    });

    test("does not retry a background operation error", async () => {
        const messages = [];
        globalThis.chrome = {
            runtime: {
                lastError: null,
                sendMessage(message, callback) {
                    messages.push(message);
                    callback({ ok: false, error: "Storage write failed." });
                },
            },
        };

        const message = { type: "add-media-to-ledger" };
        const response = await runtimeMessaging.sendMessage(message, {
            retryOnDisconnect: true,
        });

        expect({ messages, response }).toEqual({
            messages: [message],
            response: { ok: false, error: "Storage write failed." },
        });
    });

    test("retries one disconnected add request with the same request id", async () => {
        const messages = [];
        let attempt = 0;
        globalThis.chrome = {
            runtime: {
                lastError: null,
                sendMessage(message, callback) {
                    messages.push(message);
                    attempt += 1;
                    if (attempt === 1) {
                        this.lastError = {
                            message:
                                "The message port closed before a response was received.",
                        };
                        callback();
                        this.lastError = null;
                        return;
                    }

                    callback({ ok: true, added: true });
                },
            },
        };

        const message = {
            type: "add-media-to-ledger",
            requestId: "request-1",
        };
        const response = await runtimeMessaging.sendMessage(message, {
            retryOnDisconnect: true,
            retryDelayMs: 0,
        });

        expect({ messages, response }).toEqual({
            messages: [message, message],
            response: { ok: true, added: true },
        });
    });
});
