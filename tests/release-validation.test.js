import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import {
    assertAllowedPermissions,
    assertWorkflowShape,
    pngDimensions,
} from "../scripts/release-validation.mjs";

describe("release asset validation", () => {
    test("reads PNG dimensions from the IHDR chunk", async () => {
        const png = await readFile("store-assets/icon-128.png");
        expect(pngDimensions(png)).toEqual([128, 128]);
    });

    test("rejects a bad PNG signature", () => {
        expect(() => pngDimensions(Buffer.alloc(24))).toThrow("valid PNG");
    });

    test("rejects a missing IHDR chunk", async () => {
        const png = Buffer.from(await readFile("store-assets/icon-128.png"));
        png.write("NOPE", 12, "ascii");
        expect(() => pngDimensions(png)).toThrow("IHDR");
    });
});

describe("release manifest validation", () => {
    test("allows the expected storage permission", () => {
        expect(() =>
            assertAllowedPermissions({ permissions: ["storage"] }, "manifest"),
        ).not.toThrow();
    });

    test("rejects an unexpected permission", () => {
        expect(() =>
            assertAllowedPermissions({ permissions: ["storage", "tabs"] }, "manifest"),
        ).toThrow("tabs");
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
});
