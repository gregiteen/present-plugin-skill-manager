---
type: ui-chunk:chunk
plugin: skill-manager
id: discover-source
title: Discover authorized IDE skills
description: Inventory skill packages from configured IDE sources and read their metadata and hashes.
timestamp: "2026-11-08T10:32:00Z"
intents: [discover authorized IDE skills, list skill source packages, inspect IDE skill metadata and hashes]
surfaces: [page]
operations: [discover-ide]
data:
  - discover-ide:/ok
  - discover-ide:/count
  - discover-ide:/skills/0/id
  - discover-ide:/skills/0/name
  - discover-ide:/skills/0/description
  - discover-ide:/skills/0/ide
  - discover-ide:/skills/0/kind
  - discover-ide:/skills/0/path
  - discover-ide:/skills/0/skillMdPath
  - discover-ide:/skills/0/sha256
  - discover-ide:/error
---
<section data-design-component="proof-note" aria-label="Discover authorized IDE skills">
  <h2>Discover authorized IDE skills</h2>
  <p>Inspect source names, package IDs and content hashes. Use this inventory to decide which source needs an import preview.</p>
</section>
