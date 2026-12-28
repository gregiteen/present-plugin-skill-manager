---
type: ui-chunk:chunk
plugin: skill-manager
id: authorized-configuration
title: Authorize skill roots and execution node
description: Configure the selected node, conservative policy, owned roots and optional IDE or Decision settings from the terminal.
timestamp: "2026-11-08T10:30:00Z"
intents: [configure Skill Manager authorized roots, set the selected skill optimizer node, authorize IDE source and target]
surfaces: [page]
operations: [configure]
data:
  - configure:/configured
  - configure:/node
  - configure:/autoApply
  - configure:/maxTokens
  - configure:/roots/0/path
  - configure:/roots/0/scope
  - configure:/roots/0/repoRoot
  - configure:/ingestion/targetDir
  - configure:/ingestion/sources/0/name
  - configure:/ingestion/sources/0/path
  - configure:/ingestion/sources/0/kind
  - configure:/decision/plugin
  - configure:/decision/module
  - configure:/decision/export
  - configure:/decision/model
  - configure:/decision/secretKey
  - configure:/decision/confidence
  - configure:/decision/fit
  - configure:/decision/timeoutMs
  - configure:/decision/maxBytes
  - configure:/ok
  - configure:/error
---
<section data-design-component="proof-note" aria-label="Authorize skill roots and execution node">
  <h2>Authorize skill roots and execution node</h2>
  <p>Use the terminal's <code>skill-manager configure</code> operation on the selected node with a reviewed local configuration file. Verify the resulting authorization and policy in Home.</p>
</section>
