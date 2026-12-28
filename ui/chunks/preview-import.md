---
type: ui-chunk:chunk
plugin: skill-manager
id: preview-import
title: Preview skill import and collisions
description: Review proposed imports, identical packages and preserved conflicts against the configured destination.
timestamp: "2026-11-08T10:32:00Z"
intents: [preview skill import dry run, inspect IDE ingestion collisions, compare source and destination fingerprints]
surfaces: [page]
operations: [ingest-ide]
data:
  - ingest-ide:/ok
  - ingest-ide:/dryRun
  - ingest-ide:/targetDir
  - ingest-ide:/totalDiscovered
  - ingest-ide:/proposed
  - ingest-ide:/imported
  - ingest-ide:/skipped
  - ingest-ide:/collisions
  - ingest-ide:/registered
  - ingest-ide:/errors
  - ingest-ide:/results/0/id
  - ingest-ide:/results/0/name
  - ingest-ide:/results/0/ide
  - ingest-ide:/results/0/sourcePath
  - ingest-ide:/results/0/destPath
  - ingest-ide:/results/0/sha256
  - ingest-ide:/results/0/targetSha256
  - ingest-ide:/results/0/status
  - ingest-ide:/results/0/action
  - ingest-ide:/results/0/error
  - ingest-ide:/error
---
<section data-design-component="proof-note" aria-label="Preview skill import and collisions">
  <h2>Preview skill import and collisions</h2>
  <p>Review proposed copies and existing fingerprints before applying anything. A collision preserves the destination and remains visible in the report.</p>
</section>
