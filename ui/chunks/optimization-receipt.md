---
type: ui-chunk:chunk
plugin: skill-manager
id: optimization-receipt
title: Optimization policy and receipt
description: Confirm the selected node's optimization policy and inspect actual applied, review and error evidence.
timestamp: "2026-11-08T10:30:00Z"
intents: [run configured lossless skill optimization, inspect applied skill optimizer receipt, check saved tokens and review]
surfaces: [page]
operations: [optimize]
data:
  - optimize:/at
  - optimize:/configHash
  - optimize:/applied
  - optimize:/packages
  - optimize:/counts
  - optimize:/results/0/path
  - optimize:/results/0/status
  - optimize:/results/0/reason
  - optimize:/results/0/before
  - optimize:/results/0/after
  - optimize:/results/0/saved
  - optimize:/results/0/cached
  - optimize:/results/0/ownership/valid
  - optimize:/results/0/ownership/role
  - optimize:/results/0/ownership/owner
  - optimize:/results/0/ownership/repository_id
  - optimize:/results/0/ownership/reason
  - optimize:/results/0/ownership/expected
  - optimize:/results/0/ownership/actual
  - optimize:/ok
  - optimize:/error
---
<section data-design-component="proof-note" aria-label="Optimization policy and receipt">
  <h2>Optimization policy and receipt</h2>
  <p>Read the selected node and its apply policy. The resulting package status and token counts are the evidence for what changed.</p>
</section>
