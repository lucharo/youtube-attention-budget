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

let url = new URL(
    `https://addons.mozilla.org/api/v5/addons/addon/${encodeURIComponent(addonId)}/versions/`,
);
url.searchParams.set("page_size", "50");
const origin = url.origin;
const visited = new Set();
let found = false;

while (url) {
    if (visited.size >= 100) {
        throw new Error("AMO version lookup exceeded 100 pages.");
    }
    if (url.origin !== origin) {
        throw new Error("AMO version lookup refused a cross-origin pagination URL.");
    }
    if (visited.has(url.href)) {
        throw new Error("AMO version lookup detected a pagination cycle.");
    }
    visited.add(url.href);

    const response = await fetch(url, {
        headers: {
            Accept: "application/json",
            Authorization: `JWT ${token}`,
        },
    });

    if (response.status === 429) {
        console.error("AMO version lookup was rate limited; retrying is safe.");
        process.exit(3);
    }
    if (!response.ok) {
        throw new Error(`AMO version lookup failed with HTTP ${response.status}.`);
    }

    const page = await response.json();
    if (!Array.isArray(page.results)) {
        throw new Error("AMO version lookup returned an invalid response shape.");
    }
    found ||= page.results.some((entry) => entry.version === version);
    url = found || !page.next ? null : new URL(page.next, url);
}

if ((expectation === "present") !== found) {
    console.error(
        `Expected Firefox version ${version} to be ${expectation}, but it was ${found ? "present" : "absent"}.`,
    );
    process.exitCode = 3;
} else {
    console.log(`Firefox version ${version} is ${expectation}.`);
}
