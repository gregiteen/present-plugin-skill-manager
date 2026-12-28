---
type: ui-chunk:chunk
plugin: skill-manager
id: stale-optimization-proof
title: Check whether optimizer evidence matches current configuration
description: Compare saved optimizer metadata with a new read-only audit before using an older report to justify changes.
timestamp: "2026-11-08T23:12:00Z"
intents: [is saved skill optimization evidence stale, compare optimizer report with current audit, verify whether an optimizer report applied changes]
surfaces: [page]
operations: [status, audit]
data: ["status:/lastReport/at", "status:/lastReport/configHash", "status:/lastReport/applied", "audit:/configHash", "audit:/counts"]
---
<section data-design-component="proof-note">
  <h2>Compare saved and current proof</h2>
  <p>Read the last report time and configuration fingerprint, then compare it with the current audit. Check whether the saved report recorded an applied change or a review.</p>
</section>
