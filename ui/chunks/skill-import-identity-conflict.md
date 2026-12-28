---
type: ui-chunk:chunk
plugin: skill-manager
id: skill-import-identity-conflict
title: Investigate a skill import identity conflict
description: Compare source and destination fingerprints for an import that reported a collision.
timestamp: "2026-11-08T23:12:00Z"
intents: [why did skill import preserve a collision, inspect existing destination skill fingerprint, investigate conflicting IDE skill identity]
surfaces: [page]
panel: proofing
operations: [ingest-ide]
data: ["ingest-ide:/collisions", "ingest-ide:/results/0/status", "ingest-ide:/results/0/sha256", "ingest-ide:/results/0/targetSha256"]
---
<section data-design-component="proof-note">
  <h2>Inspect the conflicting package fingerprints</h2>
  <p>Run the import preview and inspect the collided entry. Compare the fingerprints and package identity before selecting a distinct destination or reconciling the package in its owner repository.</p>
</section>
