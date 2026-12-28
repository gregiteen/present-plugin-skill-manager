---
type: ui-chunk:chunk
plugin: skill-manager
id: stored-proof
title: Last recorded skill proof
description: Read the persisted optimizer run, its per-package evidence and counters.
timestamp: "2026-11-08T10:32:00Z"
intents: [inspect last recorded skill proof, review persisted optimizer evidence, compare prior audit and optimization state]
surfaces: [page]
operations: [status]
data:
  - status:/lastReport/at
  - status:/lastReport/configHash
  - status:/lastReport/applied
  - status:/lastReport/packages
  - status:/lastReport/counts
  - status:/lastReport/results/0/path
  - status:/lastReport/results/0/status
  - status:/lastReport/results/0/reason
  - status:/lastReport/results/0/before
  - status:/lastReport/results/0/after
  - status:/lastReport/results/0/saved
  - status:/lastReport/results/0/cached
  - status:/lastReport/results/0/ownership/valid
  - status:/lastReport/results/0/ownership/role
  - status:/lastReport/results/0/ownership/owner
  - status:/lastReport/results/0/ownership/repository_id
  - status:/lastReport/results/0/ownership/reason
  - status:/lastReport/results/0/ownership/expected
  - status:/lastReport/results/0/ownership/actual
---
<section data-design-component="proof-note" aria-label="Last recorded skill proof">
  <h2>Last recorded skill proof</h2>
  <p>Check when the report was saved, whether it applied changes, and the ownership and token estimates for each package.</p>
</section>
