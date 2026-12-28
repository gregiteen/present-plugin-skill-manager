---
type: ui-chunk:chunk
plugin: skill-manager
id: route-intent
title: Evaluate a skill routing intent
description: Read the advisory skill recommendation, candidate count, method, abstention reason and confidence evidence.
timestamp: "2026-11-08T10:32:00Z"
intents: [suggest a skill for a task, inspect advisory skill routing confidence, check route abstention]
surfaces: [page]
operations: [route]
data: [route:/advisory, route:/method, route:/selected, route:/reason, route:/candidates, route:/key, route:/at, route:/model, route:/confidence, route:/fit, route:/cached, route:/ok, route:/error]
---
<section data-design-component="proof-note" aria-label="Evaluate a skill routing intent">
  <h2>Evaluate a skill routing intent</h2>
  <p>Provide a task and read the advisory match. The method, candidate count and abstention reason explain how the owner reached its result.</p>
</section>
