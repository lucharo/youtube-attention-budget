import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import JSZip from "jszip";
import path from "node:path";

const [expectedPath, actualPath] = process.argv.slice(2).map((value) =>
    value ? path.resolve(value) : value,
);

if (!expectedPath || !actualPath) {
    throw new Error("Usage: bun scripts/compare-zip-content.mjs <expected.zip> <actual.zip>");
}

const expected = await zipContents(expectedPath);
const actual = await zipContents(actualPath);
const expectedNames = [...expected.keys()];
const actualNames = [...actual.keys()];

if (expectedNames.length === 0) {
    throw new Error(`${expectedPath} contains no files.`);
}
if (JSON.stringify(expectedNames) !== JSON.stringify(actualNames)) {
    const missing = expectedNames.filter((name) => !actual.has(name));
    const unexpected = actualNames.filter((name) => !expected.has(name));
    throw new Error(
        `ZIP file paths differ. Missing: ${missing.join(", ") || "none"}. ` +
            `Unexpected: ${unexpected.join(", ") || "none"}.`,
    );
}
for (const name of expectedNames) {
    if (expected.get(name) !== actual.get(name)) {
        throw new Error(`ZIP archives differ at ${name}.`);
    }
}

console.log("ZIP archives contain identical files.");

async function zipContents(zipPath) {
    const zip = await JSZip.loadAsync(await readFile(zipPath));
    const entries = Object.entries(zip.files)
        .filter(([, entry]) => !entry.dir)
        .sort(([left], [right]) => left.localeCompare(right));
    return new Map(
        await Promise.all(
            entries.map(async ([name, entry]) => [
                name,
                createHash("sha256")
                    .update(await entry.async("uint8array"))
                    .digest("hex"),
            ]),
        ),
    );
}
