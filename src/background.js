"use strict";

chrome.runtime.onMessage.addListener((message, sender) => {
    if (message.type !== "close-current-tab") {
        return;
    }

    if (sender.tab && typeof sender.tab.id === "number") {
        chrome.tabs.remove(sender.tab.id);
    }
});
