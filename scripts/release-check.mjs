import { readFile } from "node:fs/promises";
import JSZip from "jszip";
import path from "node:path";
import { parseDocument } from "yaml";
import {
    assertAllowedPermissions,
    assertLeanExtensionPackage,
    assertWorkflowShape,
    pngDimensions,
} from "./release-validation.mjs";

const root = path.resolve(import.meta.dirname, "..");
const dist = path.join(root, "dist");
const requiredAssets = new Map([
    ["store-assets/screenshot-home-1280x800.png", [1280, 800]],
    ["store-assets/screenshot-admission-gate-1280x800.png", [1280, 800]],
    ["store-assets/screenshot-popup-strict-mode-1280x800.png", [1280, 800]],
    ["store-assets/promo-tile-440x280.png", [440, 280]],
    ["store-assets/icon-128.png", [128, 128]],
]);
const workflowPaths = [
    ".github/workflows/ci.yml",
    ".github/workflows/release.yml",
    ".github/workflows/store-publish.yml",
];
const versionedDocPaths = ["store/chrome.md", "store/firefox.md", "store/launch.md"];
const allowedPermissions = new Set(["storage"]);

const packageJson = await readJson("package.json");
const targets = [
    {
        label: "Chrome",
        manifest: await readJson("manifest.json"),
        target: "chrome",
    },
    {
        label: "Firefox",
        manifest: await readJson("manifests/firefox.json"),
        target: "firefox",
    },
];

for (const { label, manifest } of targets) {
    assert(
        manifest.version === packageJson.version,
        `${label} manifest version ${manifest.version} does not match package version ${packageJson.version}.`,
    );
    assertAllowedPermissions(manifest, `${label} source manifest`, allowedPermissions);
}

for (const workflowPath of workflowPaths) {
    const source = await readText(workflowPath);
    const document = parseDocument(source, { prettyErrors: true });
    assert(
        document.errors.length === 0,
        `${workflowPath} is not valid YAML: ${document.errors.join("; ")}`,
    );
    assertWorkflowShape(document.toJS(), workflowPath);
    for (const match of source.matchAll(/\b(scripts\/[A-Za-z0-9._/-]+\.mjs)\b/g)) {
        await readText(match[1]);
    }
    for (const match of source.matchAll(/\bbun run ([A-Za-z0-9:_-]+)\b/g)) {
        assert(
            packageJson.scripts?.[match[1]],
            `${workflowPath} references missing package script ${match[1]}.`,
        );
    }
}
assert(packageJson.devDependencies?.["web-ext"], "web-ext must be a pinned dev dependency.");

for (const docPath of versionedDocPaths) {
    const source = await readText(docPath);
    assert(
        source.includes(packageJson.version),
        `${docPath} must reference release version ${packageJson.version}.`,
    );
}

for (const [assetPath, expectedDimensions] of requiredAssets) {
    const dimensions = pngDimensions(await readFile(path.join(root, assetPath)));
    assert(
        dimensions[0] === expectedDimensions[0] &&
            dimensions[1] === expectedDimensions[1],
        `${assetPath} must be ${expectedDimensions.join("x")}, found ${dimensions.join("x")}.`,
    );
}

for (const { label, manifest, target } of targets) {
    const zipName = `attention-budget-for-youtube-${packageJson.version}-${target}.zip`;
    const zipPath = path.join(dist, zipName);
    run(["unzip", "-tq", zipPath], `${zipName} failed its ZIP integrity check.`);

    const zip = await JSZip.loadAsync(await readFile(zipPath));
    const entries = Object.keys(zip.files);
    const uncompressedBytes = (
        await Promise.all(
            Object.values(zip.files)
                .filter((entry) => !entry.dir)
                .map(async (entry) => (await entry.async("uint8array")).byteLength),
        )
    ).reduce((total, size) => total + size, 0);
    assertLeanExtensionPackage(entries, uncompressedBytes, zipName);
    assert(entries.includes("manifest.json"), `${zipName} has no root manifest.json.`);
    assert(
        !entries.some((entry) => entry.startsWith(`${target}/`)),
        `${zipName} must contain extension files at the archive root.`,
    );

    const manifestEntry = zip.file("manifest.json");
    assert(manifestEntry, `Could not read manifest.json from ${zipName}.`);
    const packagedManifest = JSON.parse(await manifestEntry.async("string"));
    assert(
        packagedManifest.version === manifest.version,
        `${zipName} contains version ${packagedManifest.version}; expected ${manifest.version}.`,
    );
    assertAllowedPermissions(
        packagedManifest,
        `${label} packaged manifest`,
        allowedPermissions,
    );
}

console.log(
    `Release checks passed for Attention Budget for YouTube ${packageJson.version}.`,
);

async function readJson(relativePath) {
    return JSON.parse(await readText(relativePath));
}

async function readText(relativePath) {
    return readFile(path.join(root, relativePath), "utf8");
}

function run(command, failureMessage) {
    const result = Bun.spawnSync(command, {
        cwd: root,
        stderr: "pipe",
        stdout: "pipe",
    });
    if (result.exitCode !== 0) {
        const detail = result.stderr.toString().trim();
        throw new Error(detail ? `${failureMessage} ${detail}` : failureMessage);
    }
    return result.stdout.toString();
}

function assert(condition, message) {
    if (!condition) {
        throw new Error(message);
    }
}
