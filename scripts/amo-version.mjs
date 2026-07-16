import {
    amoLookupExitCode,
    findAmoVersion,
    RetryableAmoLookupError,
} from "./amo-version-lookup.mjs";

// Exit 3 means the expectation is not met; exit 4 means AMO returned a retryable
// response. Other non-zero exits are configuration, authentication, or shape failures.

const expectation = process.argv[2];
const addonId = process.env.ADDON_ID;
const token = process.env.AMO_TOKEN;
const version = process.env.VERSION;

if (!["absent", "present"].includes(expectation)) {
    throw new Error("Usage: bun scripts/amo-version.mjs <absent|present>");
}
if (!addonId || !token || !version) {
    throw new Error("ADDON_ID, AMO_TOKEN, and VERSION are required.");
}

let found;
try {
    found = await findAmoVersion({ addonId, token, version });
} catch (error) {
    if (error instanceof RetryableAmoLookupError) {
        console.error(error.message);
        process.exit(amoLookupExitCode({ expectation, retryable: true }));
    }
    throw error;
}

const exitCode = amoLookupExitCode({ expectation, found });
if (exitCode !== 0) {
    console.error(
        `Expected Firefox version ${version} to be ${expectation}, but it was ${found ? "present" : "absent"}.`,
    );
    process.exitCode = exitCode;
} else {
    console.log(`Firefox version ${version} is ${expectation}.`);
}
