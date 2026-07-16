const defaultBaseUrl = "https://addons.mozilla.org/api/v5/";

export class RetryableAmoLookupError extends Error {}

export function amoLookupExitCode({ expectation, found, retryable = false }) {
    if (retryable) {
        return 4;
    }
    return (expectation === "present") === found ? 0 : 3;
}

export async function findAmoVersion({
    addonId,
    token,
    version,
    fetchImpl = fetch,
    baseUrl = defaultBaseUrl,
    maxPages = 20,
}) {
    const addonPath = `addons/addon/${encodeURIComponent(addonId)}/`;
    const addonUrl = new URL(addonPath, baseUrl);
    let url = new URL("versions/?page_size=50", addonUrl);
    const origin = url.origin;
    const visited = new Set();

    while (url) {
        if (visited.size >= maxPages) {
            throw new Error(`AMO version lookup exceeded ${maxPages} pages.`);
        }
        if (url.origin !== origin) {
            throw new Error("AMO version lookup refused a cross-origin pagination URL.");
        }
        if (visited.has(url.href)) {
            throw new Error("AMO version lookup detected a pagination cycle.");
        }
        visited.add(url.href);

        const response = await request(fetchImpl, url, token);
        if (response.status === 404) {
            const addonResponse = await request(fetchImpl, addonUrl, token);
            if (addonResponse.ok) {
                return false;
            }
            if (addonResponse.status !== 404) {
                assertResponse(addonResponse);
            }
            throw new Error(
                `AMO returned HTTP 404 and the add-on identity could not be confirmed (HTTP ${addonResponse.status}).`,
            );
        }
        assertResponse(response);

        const page = await response.json();
        if (!Array.isArray(page.results)) {
            throw new Error("AMO version lookup returned an invalid response shape.");
        }
        if (page.results.some((entry) => entry.version === version)) {
            return true;
        }
        url = page.next ? new URL(page.next, url) : null;
    }

    return false;
}

function request(fetchImpl, url, token) {
    return fetchImpl(url, {
        headers: {
            Accept: "application/json",
            Authorization: `JWT ${token}`,
        },
    });
}

function assertResponse(response) {
    if (response.status === 429 || response.status >= 500) {
        throw new RetryableAmoLookupError(
            `AMO version lookup returned retryable HTTP ${response.status}.`,
        );
    }
    if (!response.ok) {
        throw new Error(`AMO version lookup failed with HTTP ${response.status}.`);
    }
}
