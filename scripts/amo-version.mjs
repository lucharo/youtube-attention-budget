import { evaluateAmoVersionCommand } from "./amo-version-command.mjs";

// Exit 3 means the expectation is not met; exit 4 means AMO returned a retryable
// response. Other non-zero exits are configuration, authentication, or shape failures.

const expectation = process.argv[2];
const addonId = process.env.ADDON_ID;
const token = process.env.AMO_TOKEN;
const version = process.env.VERSION;

const result = await evaluateAmoVersionCommand({
    addonId,
    baseUrl: process.env.AMO_BASE_URL,
    expectation,
    token,
    version,
});

console[result.exitCode === 0 ? "log" : "error"](result.message);
process.exitCode = result.exitCode;
