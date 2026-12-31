---
type: ui-chunk:chunk
plugin: skill-manager
id: native-proofing-summary
title: Selected-device proofing
description: Read aggregate skill proofing counts without opening package paths or account details.
timestamp: "2026-12-31T15:54:00Z"
intents: [view selected device skill proofing, inspect skill review counts, check skill errors]
surfaces: [page]
panel: proofing
operations: [home-summary]
data: ["home-summary:/state", "home-summary:/counts", "home-summary:/observedAt"]
---
<section data-design-component="proof-note" aria-label="Selected-device proofing">
  <h2>Skill proofing</h2>
  <p>Review the selected device's stored proof counts. Unknown and unobserved results remain unknown.</p>
</section>
