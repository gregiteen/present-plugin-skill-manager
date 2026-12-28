---
type: ui-chunk:chunk
plugin: skill-manager
id: proofing-desk
title: Skill proofing desk
description: Inspect the selected node, authorized skill roots, optimization policy and existing report before taking action.
timestamp: "2026-11-08T10:30:00Z"
intents: [open Skill Manager Home, check configured skill roots and execution node, review optimizer configuration status]
surfaces: [page]
panel: proofing
operations: [status]
data:
  - status:/configured
  - status:/node
  - status:/config/node
  - status:/config/autoApply
  - status:/config/maxTokens
  - status:/config/roots/0/path
  - status:/config/roots/0/scope
  - status:/config/roots/0/repoRoot
  - status:/config/ingestion/targetDir
  - status:/config/ingestion/sources/0/name
  - status:/config/ingestion/sources/0/path
  - status:/config/ingestion/sources/0/kind
  - status:/config/decision/plugin
  - status:/config/decision/module
  - status:/config/decision/export
  - status:/config/decision/model
  - status:/config/decision/secretKey
  - status:/config/decision/confidence
  - status:/config/decision/fit
  - status:/config/decision/timeoutMs
  - status:/config/decision/maxBytes
  - status:/lastReport
---
<section data-design-component="proof-note" aria-label="Skill proofing desk">
  <p data-design-component="proof-label">Scope and ownership</p>
  <h2>Skill proofing desk</h2>
  <p>Check the selected execution node, the authorized roots and the current policy. Review the last recorded report before starting a new proof.</p>
</section>
