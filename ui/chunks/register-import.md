---
type: ui-chunk:chunk
plugin: skill-manager
id: register-import
title: Apply and verify skill registration
description: Confirm a previewed import and inspect copied, preserved, failed and registered package results.
timestamp: "2026-11-08T10:32:00Z"
intents: [confirm approved IDE skill imports, inspect skill registration results, verify copied and registered skills]
surfaces: [page]
operations: [ingest-ide-apply]
data:
  - ingest-ide-apply:/ok
  - ingest-ide-apply:/dryRun
  - ingest-ide-apply:/targetDir
  - ingest-ide-apply:/totalDiscovered
  - ingest-ide-apply:/proposed
  - ingest-ide-apply:/imported
  - ingest-ide-apply:/skipped
  - ingest-ide-apply:/collisions
  - ingest-ide-apply:/registered
  - ingest-ide-apply:/errors
  - ingest-ide-apply:/results/0/id
  - ingest-ide-apply:/results/0/name
  - ingest-ide-apply:/results/0/ide
  - ingest-ide-apply:/results/0/sourcePath
  - ingest-ide-apply:/results/0/destPath
  - ingest-ide-apply:/results/0/sha256
  - ingest-ide-apply:/results/0/targetSha256
  - ingest-ide-apply:/results/0/status
  - ingest-ide-apply:/results/0/action
  - ingest-ide-apply:/results/0/registration
  - ingest-ide-apply:/results/0/error
  - ingest-ide-apply:/error
---
<section data-design-component="proof-note" aria-label="Apply and verify skill registration">
  <h2>Apply and verify skill registration</h2>
  <p>Confirm copying the proposed packages on the selected node. Check both the filesystem outcome and the registration result for each package.</p>
</section>
