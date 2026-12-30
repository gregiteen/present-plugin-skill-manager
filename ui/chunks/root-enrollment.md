---
type: ui-chunk:chunk
plugin: skill-manager
id: root-enrollment
title: Preview and apply skill root enrollment
description: Review candidate skill roots and enroll revision-checked roots without overwriting existing optimizer configuration.
timestamp: "2026-12-30T21:42:00Z"
intents: [preview skill root enrollment, enroll authorized skill root, preserve existing Skill Manager configuration]
surfaces: [page]
operations: [root-preview, root-apply]
---
<section data-design-component="proof-note" aria-label="Skill root enrollment">
  <p data-design-component="proof-label">Root authority</p>
  <h2>Preview and apply skill root enrollment</h2>
  <p>Run <code>root-preview</code> to inspect exact root enrollment diffs before writing, then commit the reviewed revision with <code>root-apply</code> while preserving existing configuration.</p>
</section>