---
type: ui-chunk:chunk
plugin: skill-manager
id: audit-packages
title: Audit skill package changes
description: Read package counts, ownership evidence, estimated token changes and review reasons without applying optimization.
timestamp: "2026-11-08T10:30:00Z"
intents: [audit changed skill packages, inspect skill ownership and token estimates, review audit errors without applying]
surfaces: [page]
operations: [audit]
data:
  - audit:/at
  - audit:/configHash
  - audit:/applied
  - audit:/packages
  - audit:/counts
  - audit:/results/0/path
  - audit:/results/0/status
  - audit:/results/0/reason
  - audit:/results/0/before
  - audit:/results/0/after
  - audit:/results/0/saved
  - audit:/results/0/cached
  - audit:/results/0/ownership/valid
  - audit:/results/0/ownership/role
  - audit:/results/0/ownership/owner
  - audit:/results/0/ownership/repository_id
  - audit:/results/0/ownership/reason
  - audit:/results/0/ownership/expected
  - audit:/results/0/ownership/actual
  - audit:/ok
  - audit:/error
---
<section data-design-component="proof-note" aria-label="Audit skill package changes">
  <h2>Audit skill package changes</h2>
  <p>Review ownership, token estimates and exceptions. A review or error count needs attention even when other packages are current.</p>
</section>
