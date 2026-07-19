import {
    amoLookupExitCode,
    findAmoVersion,
    RetryableAmoLookupError,
} from "./amo-version-lookup.mjs";

export async function evaluateAmoVersionCommand({
    expectation,
    addonId,
    baseUrl,
    token,
    version,
    lookup = findAmoVersion,
}) {
    if (!["absent", "present"].includes(expectation)) {
        return {
            exitCode: 1,
            message: "Usage: bun scripts/amo-version.mjs <absent|present>",
        };
    }
    if (!addonId || !token || !version) {
        return {
            exitCode: 1,
            message: "ADDON_ID, AMO_TOKEN, and VERSION are required.",
        };
    }

    let found;
    try {
        found = await lookup({ addonId, baseUrl, token, version });
    } catch (error) {
        if (error instanceof RetryableAmoLookupError) {
            return {
                exitCode: amoLookupExitCode({ expectation, retryable: true }),
                message: error.message,
            };
        }
        throw error;
    }

    const exitCode = amoLookupExitCode({ expectation, found });
    return {
        exitCode,
        message:
            exitCode === 0
                ? `Firefox version ${version} is ${expectation}.`
                : `Expected Firefox version ${version} to be ${expectation}, but it was ${found ? "present" : "absent"}.`,
    };
}
