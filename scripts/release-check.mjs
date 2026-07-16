import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseDocument } from "yaml";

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
const releaseScriptPaths = ["scripts/amo-jwt.mjs", "scripts/amo-version.mjs"];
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
    assertAllowedPermissions(manifest, `${label} source manifest`);
}

for (const workflowPath of workflowPaths) {
    const source = await readText(workflowPath);
    const document = parseDocument(source, { prettyErrors: true });
    assert(
        document.errors.length === 0,
        `${workflowPath} is not valid YAML: ${document.errors.join("; ")}`,
    );
    const workflow = document.toJS();
    assert(workflow.on, `${workflowPath} must define workflow triggers.`);
    assert(
        workflow.jobs && Object.keys(workflow.jobs).length > 0,
        `${workflowPath} must define at least one job.`,
    );
    for (const [jobName, job] of Object.entries(workflow.jobs)) {
        assert(job["runs-on"] || job.uses, `${workflowPath} job ${jobName} has no runner.`);
        if (job["runs-on"]) {
            assert(
                Array.isArray(job.steps) && job.steps.length > 0,
                `${workflowPath} job ${jobName} has no steps.`,
            );
        }
        const dependencies = Array.isArray(job.needs)
            ? job.needs
            : job.needs
              ? [job.needs]
              : [];
        for (const dependency of dependencies) {
            assert(
                Object.hasOwn(workflow.jobs, dependency),
                `${workflowPath} job ${jobName} needs unknown job ${dependency}.`,
            );
        }
    }
}

for (const scriptPath of releaseScriptPaths) {
    const source = await readText(scriptPath);
    assert(source.trim().length > 0, `${scriptPath} must not be empty.`);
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

    const entries = run(
        ["unzip", "-Z1", zipPath],
        `Could not inspect ${zipName}.`,
    )
        .trim()
        .split("\n");
    assert(entries.includes("manifest.json"), `${zipName} has no root manifest.json.`);

    const packagedManifest = JSON.parse(
        run(
            ["unzip", "-p", zipPath, "manifest.json"],
            `Could not read manifest.json from ${zipName}.`,
        ),
    );
    assert(
        packagedManifest.version === manifest.version,
        `${zipName} contains version ${packagedManifest.version}; expected ${manifest.version}.`,
    );
    assertAllowedPermissions(packagedManifest, `${label} packaged manifest`);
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

function pngDimensions(buffer) {
    const pngSignature = "89504e470d0a1a0a";
    assert(
        buffer.length >= 24 && buffer.subarray(0, 8).toString("hex") === pngSignature,
        "Store asset is not a valid PNG file.",
    );
    assert(
        buffer.subarray(12, 16).toString("ascii") === "IHDR",
        "Store asset has no PNG IHDR header.",
    );
    return [buffer.readUInt32BE(16), buffer.readUInt32BE(20)];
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

function assertAllowedPermissions(manifest, label) {
    const unexpected = (manifest.permissions || []).filter(
        (permission) => !allowedPermissions.has(permission),
    );
    assert(
        unexpected.length === 0,
        `${label} requests unexpected permissions: ${unexpected.join(", ")}.`,
    );
}
