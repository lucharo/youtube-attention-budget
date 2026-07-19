const issuer = process.env.AMO_JWT_ISSUER;
const secret = process.env.AMO_JWT_SECRET;

if (!issuer || !secret) {
    console.error("AMO_JWT_ISSUER and AMO_JWT_SECRET are required.");
    process.exit(1);
}

const now = Math.floor(Date.now() / 1000);
const header = encodeJson({ alg: "HS256", typ: "JWT" });
const payload = encodeJson({
    exp: now + 300,
    iat: now,
    iss: issuer,
    jti: crypto.randomUUID(),
});
const unsignedToken = `${header}.${payload}`;
const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"],
);
const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(unsignedToken),
);

console.log(`${unsignedToken}.${base64Url(new Uint8Array(signature))}`);

function encodeJson(value) {
    return base64Url(new TextEncoder().encode(JSON.stringify(value)));
}

function base64Url(bytes) {
    return Buffer.from(bytes)
        .toString("base64")
        .replaceAll("+", "-")
        .replaceAll("/", "_")
        .replace(/=+$/, "");
}
