export function pngDimensions(buffer) {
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

export function assertAllowedPermissions(manifest, label, allowed = new Set(["storage"])) {
    const unexpected = (manifest.permissions || []).filter(
        (permission) => !allowed.has(permission),
    );
    assert(
        unexpected.length === 0,
        `${label} requests unexpected permissions: ${unexpected.join(", ")}.`,
    );
}

export function assertWorkflowShape(workflow, workflowPath) {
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

function assert(condition, message) {
    if (!condition) {
        throw new Error(message);
    }
}
