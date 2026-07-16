import { createHash } from "node:crypto";
import path from "node:path";

const [expectedPath, actualPath] = process.argv.slice(2).map((value) =>
    value ? path.resolve(value) : value,
);

if (!expectedPath || !actualPath) {
    throw new Error("Usage: bun scripts/compare-zip-content.mjs <expected.zip> <actual.zip>");
}

const expected = zipContents(expectedPath);
const actual = zipContents(actualPath);
const expectedNames = [...expected.keys()];
const actualNames = [...actual.keys()];

if (JSON.stringify(expectedNames) !== JSON.stringify(actualNames)) {
    throw new Error("ZIP archives do not contain the same file paths.");
}
for (const name of expectedNames) {
    if (expected.get(name) !== actual.get(name)) {
        throw new Error(`ZIP archives differ at ${name}.`);
    }
}

console.log("ZIP archives contain identical files.");

function zipContents(zipPath) {
    const entries = run(["unzip", "-Z1", zipPath])
        .toString()
        .trim()
        .split("\n")
        .filter((entry) => entry && !entry.endsWith("/"))
        .sort();
    return new Map(
        entries.map((entry) => [
            entry,
            createHash("sha256").update(run(["unzip", "-p", zipPath, entry])).digest("hex"),
        ]),
    );
}

function run(command) {
    const result = Bun.spawnSync(command, { stderr: "pipe", stdout: "pipe" });
    if (result.exitCode !== 0) {
        throw new Error(result.stderr.toString().trim() || `Command failed: ${command[0]}`);
    }
    return result.stdout;
}
