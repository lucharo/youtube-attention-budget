# Architecture Decisions

## ADR-001: Budget Attention, Not Generic Screen Time

**Decision:** Model two independent rolling budgets: admitted content count and actual watched seconds.

**Why:** Count captures exposure and context switching; watched time captures total consumption. Either signal alone misses an important cost.

## ADR-002: Rolling 24-Hour Window

**Decision:** Entries and watched time expire from the active budget exactly 24 hours after they were recorded.

**Why:** This avoids a midnight reset loophole and matches the existing fuller implementation.

## ADR-003: One Shared Cross-Browser Source

**Decision:** Keep shared HTML, CSS, and JavaScript while generating browser-specific Manifest V3 packages.

**Why:** Chrome and Firefox differ mainly in background execution and manifest metadata. Forking product logic would create unnecessary drift.

## ADR-004: Human Curation Is A Mode

**Decision:** Fold search-first decluttering into this extension behind a Human curation toggle.

**Why:** Attention budgeting and algorithm-free navigation reinforce each other, but users must be able to use either independently.

## ADR-005: Accountability PIN, Not Security Claim

**Decision:** Use a local hashed PIN to gate weakening actions in strict mode while clearly documenting that browser-level removal remains possible.

**Why:** Asking another person to retain the PIN provides useful low-tech accountability without making a false tamper-resistance promise.

## ADR-006: Explicit Video Exemptions

**Decision:** Support individual-video exemptions only.

**Why:** It solves repeat-use cases such as music while keeping the interface and policy understandable. Automatic classification and broad channel exemptions would create bypasses and complexity.

## ADR-007: Reuse Ideas, Not Minimal YouTube Code

**Decision:** Credit Minimal YouTube's search-first concept but retain this project's existing implementation.

**Why:** The current branch already provides a more compatible overlay, budget navigation, and state handling. Importing the fork would duplicate route and CSS ownership.
