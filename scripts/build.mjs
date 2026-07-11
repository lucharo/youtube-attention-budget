import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const dist = path.join(root, "dist");
const targets = {
    chrome: path.join(dist, "chrome"),
    firefox: path.join(dist, "firefox"),
};

await rm(dist, { force: true, recursive: true });
await mkdir(dist, { recursive: true });

for (const target of Object.values(targets)) {
    await mkdir(target, { recursive: true });
    await cp(path.join(root, "src"), path.join(target, "src"), {
        recursive: true,
    });
    await cp(path.join(root, "assets"), path.join(target, "assets"), {
        recursive: true,
    });
}

await cp(path.join(root, "manifest.json"), path.join(targets.chrome, "manifest.json"));
await cp(
    path.join(root, "manifests", "firefox.json"),
    path.join(targets.firefox, "manifest.json"),
);

for (const [browser, target] of Object.entries(targets)) {
    const manifest = JSON.parse(await readFile(path.join(target, "manifest.json"), "utf8"));
    const zipName = `attention-budget-for-youtube-${manifest.version}-${browser}.zip`;
    const zipPath = path.join(dist, zipName);
    let zip;
    try {
        zip = Bun.spawn(["zip", "-qr", zipPath, "."], {
            cwd: target,
            stderr: "inherit",
            stdout: "inherit",
        });
    } catch (error) {
        throw new Error("Packaging requires the zip CLI.", { cause: error });
    }
    const exitCode = await zip.exited;
    if (exitCode !== 0) {
        throw new Error(`Could not package ${browser} build.`);
    }
}

await writeFile(
    path.join(dist, "README.txt"),
    "Load dist/chrome in Chrome or Brave. Load dist/firefox/manifest.json in Firefox about:debugging.\n",
);

console.log("Built Chrome and Firefox extension packages in dist/.");
