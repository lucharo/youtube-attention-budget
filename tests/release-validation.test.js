import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
    assertAllowedPermissions,
    assertLeanExtensionPackage,
    assertWorkflowShape,
    pngDimensions,
} from "../scripts/release-validation.mjs";

const allowedPermissions = new Set(["storage"]);
const iconPath = path.join(import.meta.dirname, "..", "store-assets", "icon-128.png");

describe("release asset validation", () => {
    test("reads PNG dimensions from the IHDR chunk", async () => {
        const png = await readFile(iconPath);
        expect(pngDimensions(png)).toEqual([128, 128]);
    });

    test("rejects a bad PNG signature", () => {
        expect(() => pngDimensions(Buffer.alloc(24))).toThrow("valid PNG");
    });

    test("rejects a missing IHDR chunk", async () => {
        const png = Buffer.from(await readFile(iconPath));
        png.write("NOPE", 12, "ascii");
        expect(() => pngDimensions(png)).toThrow("IHDR");
    });
});

describe("release manifest validation", () => {
    test("allows the expected storage permission", () => {
        expect(() =>
            assertAllowedPermissions(
                { permissions: ["storage"] },
                "manifest",
                allowedPermissions,
            ),
        ).not.toThrow();
    });

    test("rejects an unexpected permission", () => {
        expect(() =>
            assertAllowedPermissions(
                { permissions: ["storage", "tabs"] },
                "manifest",
                allowedPermissions,
            ),
        ).toThrow("tabs");
    });

    test("allows a manifest with no optional permissions", () => {
        expect(() =>
            assertAllowedPermissions({}, "manifest", allowedPermissions),
        ).not.toThrow();
    });
});

describe("release package validation", () => {
    const runtimeEntries = [
        "manifest.json",
        "src/",
        "src/content.js",
        "assets/",
        "assets/icons/icon-16.png",
    ];

    test("allows a lean runtime-only package", () => {
        expect(() =>
            assertLeanExtensionPackage(runtimeEntries, 200_000, "extension.zip"),
        ).not.toThrow();
    });

    test("rejects tooling such as node_modules", () => {
        expect(() =>
            assertLeanExtensionPackage(
                [...runtimeEntries, "node_modules/tool/index.js"],
                200_000,
                "extension.zip",
            ),
        ).toThrow("node_modules");
    });

    test("rejects an oversized runtime package", () => {
        expect(() =>
            assertLeanExtensionPackage(runtimeEntries, 1_000_001, "extension.zip", 1_000_000),
        ).toThrow("1000001 bytes");
    });
});

describe("release workflow validation", () => {
    const validJob = { "runs-on": "ubuntu-latest", steps: [{ run: "true" }] };

    test("accepts a triggered workflow with runnable jobs", () => {
        expect(() =>
            assertWorkflowShape({ on: { push: {} }, jobs: { check: validJob } }, "ci.yml"),
        ).not.toThrow();
    });

    test("rejects a workflow with no triggers", () => {
        expect(() => assertWorkflowShape({ jobs: { check: validJob } }, "ci.yml")).toThrow(
            "triggers",
        );
    });

    test("rejects a workflow with no jobs", () => {
        expect(() => assertWorkflowShape({ on: { push: {} }, jobs: {} }, "ci.yml")).toThrow(
            "at least one job",
        );
    });

    test("rejects a job with no runner", () => {
        expect(() =>
            assertWorkflowShape({ on: { push: {} }, jobs: { check: { steps: [] } } }, "ci.yml"),
        ).toThrow("no runner");
    });

    test("rejects a runnable job with no steps", () => {
        expect(() =>
            assertWorkflowShape(
                { on: { push: {} }, jobs: { check: { "runs-on": "ubuntu-latest" } } },
                "ci.yml",
            ),
        ).toThrow("no steps");
    });

    test("rejects a multiline run step without explicit shell guards", () => {
        expect(() =>
            assertWorkflowShape(
                {
                    on: { push: {} },
                    jobs: {
                        check: {
                            "runs-on": "ubuntu-latest",
                            steps: [{ run: "first\nsecond" }],
                        },
                    },
                },
                "ci.yml",
            ),
        ).toThrow("shell guards");
    });

    test("rejects an unknown job dependency", () => {
        expect(() =>
            assertWorkflowShape(
                {
                    on: { push: {} },
                    jobs: { check: { ...validJob, needs: "missing" } },
                },
                "ci.yml",
            ),
        ).toThrow("unknown job missing");
    });

    test("rejects an unknown job dependency in array form", () => {
        expect(() =>
            assertWorkflowShape(
                {
                    on: { push: {} },
                    jobs: { check: { ...validJob, needs: ["missing"] } },
                },
                "ci.yml",
            ),
        ).toThrow("unknown job missing");
    });
});
