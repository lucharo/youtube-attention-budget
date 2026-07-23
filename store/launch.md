# Controlled Store Launch

The repository builds release-ready Chrome and Firefox packages, but nothing in the
normal CI or tag workflow submits them to a browser store. Store submission is a
manual workflow. The first Chrome release, `0.2.0`, was submitted in the Developer
Dashboard with automatic publication after approval enabled. The reusable GitHub
workflow uses staged publishing for later updates, so those approvals do not publish
until Luis releases them.

## Release inputs

- Product version: `0.2.2`
- Git tag: `v0.2.2`
- Firefox add-on ID: `attention-budget-for-youtube@lucharo.dev`
- Privacy policy: `https://github.com/lucharo/youtube-attention-budget/blob/main/PRIVACY.md`
- Support: `https://github.com/lucharo/youtube-attention-budget/issues`
- Chrome package: `dist/attention-budget-for-youtube-0.2.2-chrome.zip`
- Firefox package: `dist/attention-budget-for-youtube-0.2.2-firefox.zip`

When the version changes, update `package.json`, `manifest.json`, and
`manifests/firefox.json` together. `bun run release:check` rejects disagreement and
derives the package filenames from the shared version.

## Store assets

Upload these files exactly as named:

- `store-assets/screenshot-home-1280x800.png` — search-first Human curation home.
- `store-assets/screenshot-admission-gate-1280x800.png` — new-video admission gate.
- `store-assets/screenshot-popup-strict-mode-1280x800.png` — popup settings with strict mode.
- `store-assets/promo-tile-440x280.png` — Chrome small promotional tile.
- `store-assets/icon-128.png` — existing product icon for the listing.

The screenshots come from the real unpacked `dist/chrome` build. The same build is
smoke-tested in Firefox/Zen from `dist/firefox`. The release check verifies every PNG
dimension and rejects a missing asset.

## Chrome Web Store dashboard

1. Use a Chrome Web Store developer account with 2-Step Verification enabled.
2. Create the initial item either in the Developer Dashboard or with the Web Store
   API v1 `items.insert` upload endpoint. API v2 only uploads packages to an
   existing item.
3. Set the default language to English and category to Productivity.
4. Copy the name, summary, description, and permission declarations from
   `store/chrome.md` without rewriting them in the dashboard.
5. Set the single purpose to: `Help people make deliberate YouTube choices by
   enforcing local count and watch-time budgets.`
6. In Privacy practices, declare no collection, sale, or use of user data. The
   extension stores settings and history locally and loads saved thumbnail images
   directly from `i.ytimg.com`.
7. Set the privacy-policy URL and support URL from **Release inputs**.
8. Upload all five files from **Store assets**.
9. In Publisher settings, record the assigned publisher ID and item ID for the
   repository variables below.

The permission declarations are intentionally limited to:

- `storage`: local settings, whitelist, and attention history.
- YouTube content-script access: admission gates and Human curation controls.
- `https://i.ytimg.com/*`: thumbnails in local history.

The extension does not request `tabs`. Rejecting a video sends a message from the
current content-script tab and the background worker calls `chrome.tabs.remove()` for
that sender tab only.

### Chrome API credentials

In a Google Cloud project, enable Chrome Web Store API v2, create a Web application
OAuth client, add `https://developers.google.com/oauthplayground` as an authorized
redirect URI, and authorize the scope
`https://www.googleapis.com/auth/chromewebstore` in OAuth Playground. Exchange the
authorization code for a refresh token while signed in as an owner of the store item.

Add these GitHub Actions secrets:

- `CWS_CLIENT_ID`
- `CWS_CLIENT_SECRET`
- `CWS_REFRESH_TOKEN`

Add these GitHub Actions repository variables after the dashboard assigns them:

- `CWS_PUBLISHER_ID`
- `CWS_EXTENSION_ID`

Chrome API submission through the reusable workflow uses `STAGED_PUBLISH` and blocks
on validation warnings. After review approval, a workflow-submitted version remains
staged until Luis explicitly publishes it in the Developer Dashboard. This does not
apply to the initial `0.2.0` dashboard submission, which has automatic publication
after approval enabled.

## Firefox Add-ons dashboard

1. Sign in to the AMO Developer Hub and accept the current distribution agreement.
2. Confirm the listing uses add-on ID
   `attention-budget-for-youtube@lucharo.dev`; it is fixed in the Firefox manifest.
3. Set category to Privacy & Security.
4. Copy the name, summary, description, and permission declarations from
   `store/firefox.md`.
5. Set the privacy-policy URL and support URL from **Release inputs**.
6. Upload the three 1280x800 screenshots and `store-assets/icon-128.png` if AMO asks
   for a listing icon separate from the packaged icon.
7. Create JWT credentials at the AMO API credentials page.

Add these GitHub Actions secrets:

- `AMO_JWT_ISSUER`
- `AMO_JWT_SECRET`

The pinned `web-ext` submission uses `store/firefox-metadata.json` for the required
initial category and summary. The package is readable source JavaScript, so no
separate source archive is needed unless Mozilla explicitly requests one.

## GitHub environment approval

Create an Actions environment named `browser-stores` and add Luis as a required
reviewer. Both store jobs use this environment. Keep its secrets in the repository
secret names above; the environment approval is the final human gate before the jobs
can read them and submit.

## Dry run and release

From a clean checkout:

```bash
bun install --frozen-lockfile
bun run release:check
```

After confirming the package version and release notes, create and push the annotated
tag. Pushing the tag runs `.github/workflows/release.yml`, repeats the release check,
creates the GitHub release, and attaches both validated ZIPs.

```bash
git tag -a v0.2.2 -m "Attention Budget for YouTube v0.2.2"
git push origin v0.2.2
```

Exercise the store workflow without credentials or submission first:

```bash
gh workflow run store-publish.yml --ref main \
  -f tag=v0.2.2 \
  -f target=both \
  -f mode=build-only
```

After the build-only run passes, dispatch the guarded jobs. The `browser-stores`
environment approval is the human submission gate; `confirm_version` must also match
the package version so a stale dispatch form fails before credentials are used.

```bash
gh workflow run store-publish.yml --ref main \
  -f tag=v0.2.2 \
  -f target=both \
  -f mode=submit \
  -f confirm_version=0.2.2
```

Concurrency prevents two runs for the same tag. The Chrome job checks both
published and submitted store revisions before upload; the Firefox job uses an
authenticated, fully paginated exact-version lookup that includes non-public
submissions. Both jobs verify the submitted version after the store accepts it.

If one store succeeds and the other fails, rerun with `target=chrome` or
`target=firefox` for the failed store only. Do not rerun `target=both` after a partial
success.

If the store submission step succeeds but only the following verification step fails,
do not rerun submission. Confirm the exact version in that store dashboard and record
the verification result manually; the duplicate guard intentionally blocks a second
upload of the same version.

## Failed review, cancellation, and rollback

### Chrome

- While a submission is under review, cancel it in the Developer Dashboard or call
  the v2 `cancelSubmission` endpoint. The previously published version remains live.
- If review approves a submission made by the staged workflow, do not publish it until
  launch approval. The initial `0.2.0` dashboard submission instead publishes
  automatically after approval.
- After rejection, fix the cited issue, increment all three version files, rerun the
  release process, and submit the new version. Never reuse a rejected version number.
- If a faulty version is already public, stop its rollout in the dashboard when that
  control is available and submit a higher fixed version. Do not try to upload an older
  package over the current version.

### Firefox

- Cancel or delete a pending version from the AMO Developer Hub before submitting a
  replacement.
- After rejection, fix the cited issue, increment all three version files, and submit a
  new version. Do not reuse the rejected version number.
- If a faulty version is public, disable its listing if immediate containment is needed
  and submit a higher fixed version. Existing installations keep the last signed build
  until AMO serves the replacement or the add-on is blocked.

## Private and incognito wording

Use this wording in both listings and review notes:

> Private/incognito access is optional and must be granted manually in the browser's
> extension settings. When granted, regular and private windows share the same local
> attention budget. Attention Budget cannot enable private-window access itself.

Do not claim that private access is automatic. Chrome and Firefox may show different
dashboard labels, but the user-visible behavior above is the contract.
