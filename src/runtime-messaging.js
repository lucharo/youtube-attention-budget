"use strict";

globalThis.AttentionBudgetRuntimeMessaging = (() => {
    const DISCONNECT_ERROR =
        /message port closed|receiving end does not exist|could not establish connection/i;

    function sendMessageOnce(message) {
        return new Promise((resolve) => {
            try {
                chrome.runtime.sendMessage(message, (response) => {
                    const error = chrome.runtime.lastError;
                    resolve(
                        error
                            ? { ok: false, error: error.message }
                            : response || {
                                  ok: false,
                                  error: "No background response.",
                              },
                    );
                });
            } catch (error) {
                resolve({ ok: false, error: String(error) });
            }
        });
    }

    async function sendMessage(message, options = {}) {
        const response = await sendMessageOnce(message);
        if (
            !options.retryOnDisconnect ||
            response.ok ||
            !DISCONNECT_ERROR.test(response.error || "")
        ) {
            return response;
        }

        await new Promise((resolve) =>
            setTimeout(resolve, options.retryDelayMs ?? 150),
        );
        return sendMessageOnce(message);
    }

    return { sendMessage };
})();
