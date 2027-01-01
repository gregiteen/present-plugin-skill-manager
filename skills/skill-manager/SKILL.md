---
name: skill-manager
description: "Conservative skill optimization on an explicitly selected daemon node and authorized roots."
version: 1.2.17
repo_scoped: false
---

# Skill Manager

Conservative skill optimization on an explicitly selected daemon node and authorized roots.

## When to Use

Use the `skill-manager` Present plugin (`total-recall skill-manager`) instead of ad-hoc scripts or raw commands whenever working on skill manager tasks.

## Record skill requirements

1. Identify the owning skill and read its current source. Record the requirement and acceptance check in the owning project's existing plan.
2. Apply the requirement to the canonical skill through Skill Manager's agent-facing update command. Keep the source revision and any publication or projection receipt in the project tracker.
3. Use the updated skill in a relevant task and verify the delivered revision in the task capsule. Lessons Reviewer decides where a learned directive belongs. It sends skill-specific changes to Skill Manager and saves general rules in the appropriate brain.

Skill Manager owns global and repository-scoped skills, including bundled skills. A relevant global skill can be delivered in any project. A repository skill is available only in its owning repository. The repository containing a global canonical source does not determine delivery scope.

Use bundled-register to review the four bundled canonical sources and bundled-register-apply with its reviewed revision. Core consumes the versioned public release projection. For a registered layered install, the shared and repository instructions carry independent revisions. Canonical updates refresh an adopted shared core while preserving the authored repository layer.

## Commands

```bash
total-recall skill-manager --help
total-recall skill-manager configure  # Select a node and authorized skill roots from a JSON configuration
total-recall skill-manager status  # Show selection, configuration and last report
present skill-manager home-summary --json  # Selected-node aggregate proofing counts; no paths or package rows
total-recall skill-manager audit  # Inspect changed skill packages without applying changes
total-recall skill-manager optimize  # Run configured conservative optimization on the selected node, optionally with --package <path>
total-recall skill-manager gap  # Research a topic with --evidence <session ref> through Metaharness and record a review draft
total-recall skill-manager route  # Suggest one skill using metadata or a configured provider and record the result
total-recall skill-manager export <id> --scope global --json
total-recall skill-manager update <id> --scope global --patch <file> --json
total-recall skill-manager update-apply <id> --scope global --patch <file> --json
total-recall skill-manager version-preview <id> --scope global --version <semver> --expected-revision <rev> --json
total-recall skill-manager version-apply <id> --scope global --version <semver> --expected-revision <rev> --provenance <text> --json
total-recall skill-manager root-preview <abs-root> --scope global|repository [--repo <abs-repo>]  # Preview incremental skill root enrollment
total-recall skill-manager root-apply <abs-root> --scope global|repository [--repo <abs-repo>] --revision <rev>  # Apply reviewed skill root enrollment
total-recall skill-manager bundled-adopt [--repo <abs-path>]  # Preview bundled skill adoption
total-recall skill-manager bundled-adopt-apply --revision <rev> [--repo <abs-path>]  # Apply reviewed bundled skill adoption
total-recall skill-manager bundled-project [--out <abs-dir> --revision <rev>]  # Build public Core scaffold projection
total-recall skill-manager bundled-verify <projection-root> --revision <rev>  # Verify isolated Core scaffold projection
total-recall skill-manager lesson-apply <receipt-id> --patch <file>  # Apply a reviewed lesson update to its scoped source
total-recall skill-manager discover-ide  # List skill packages in authorized IDE sources
total-recall skill-manager ingest-ide  # Preview ingestion without writing to disk or registry
total-recall skill-manager ingest-ide-apply --revision <preview-revision>  # Apply only the approved preview
total-recall skill-manager list|find|scan|create|remove|register|unregister|deploy|track|discover|sync|publish|generate-expert|skill-status  # Skill catalog, registration, deployment, tracking, and registry status operations
```

Skill Manager's `write-guard` runtime module blocks direct agent file writes to any `SKILL.md` or skill package asset and redirects them to `present skill-manager` (`export` -> `update-apply` / `version-apply`).

`gap` links new evidence to an equivalent recent review draft when available.
Gap research uses a verified included plan and records when a quota hold ends.
Automatic Lesson Skill Gap requests supply the approved harness and model pairs.
Gap research tries the next approved pair when the current one is unavailable.
`optimize` returns the package paths, reasons, and requested actions in
`reviewRequests`. A handled review exits successfully. Use `status` to read the
persisted optimizer report.
Read the returned `reviewId` in `status`. New research uses one bounded,
read-only Metaharness turn. A linked skill package is marked for review and
its links are left untouched.

For an existing registered source, export the skill and use its `source.revision`
as `expectedRevision` in the patch JSON. Set `provenance` to the owning project
requirement reference. Set `before` to one unique span of authored body text and
`after` to its replacement. Use `--scope repository --repo <absolute path>` for
a repository-authorized source. Review the preview before applying the same
patch. If the revision is stale, export the skill again and review the edit
against the current text. Record the source path, saved revision and projection states with the
requirement in the owner tracker.

To bump a skill version, export the canonical skill and pass its
`source.revision` to `version-preview`. For repository scope, also pass the
absolute `--repo` path. Review the before and after versions and the proposed
revision, then run `version-apply` with the same inputs and release provenance.
The operation sets only the existing version field, or adds `metadata.version`
when neither version field exists. Use strict SemVer. Lower precedence is
refused and equal precedence returns `unchanged` without a write. A successful
apply returns a receipt with its ID and provenance. Export the skill again to
verify that receipt in `receipts`, then record the receipt ID and revision in
the owning project tracker.

## Curation suite, CLI undo & rule-to-skill folding

- **Scoped curation suite per plugin and repository:** Every plugin and active repository operates a scoped curation suite—CLI Curator (`composable-cli`, owned by Lesson Review and scheduled via `automations`), Skill Curator (`skill-manager`), Rule/Memory Curator (Lesson Review + `system-curator`), Project Coordinator (`project-manager`), Docs Curator (`openwiki`), and Failure/Alert Curator (`meta-harness learn` + `operator-alerts`).
- **Versioned, benchmarked, undoable CLI curation:** All CLI Curator and `composable-cli` mutations (`create`, `update`, `remove`/prune, `promote`, `migrate`, bundle `sync`) maintain a versioned diff changelog, benchmark workload efficiency before and after changes (recording command version, node, method, sample size, and metrics), support transactional undo that restores prior versions, and sync/reload across reachable Mesh nodes and preflight CLI indexes.
- **Cohesive rule-to-skill folding & no re-ack on in-capsule edits:** When a rule is routed to a skill, read the skill, classify the rule as already covered, contradicting, or new, rewrite the affected section cohesively into one document, and archive the rule as `written:<skill>` (never append raw rule text or silently pick a winner on contradictions). Editing a skill already loaded in the active session capsule never requires a preflight re-ack.

### Native proofing owner contract
Scoped Home now requests only the typed skillManagerSummary callback. The browser never dispatches generic CLI operations for this owner; terminal CLI home-summary remains exact, selected-node and read-only. The fixed signed owner endpoint must validate local/global scope and current owner receipt, exposing only projected proofing counts. This release declares no generic native Home reads. The plum sparkle/check logo belongs to this owner, with existing brand color and shared glass controls. No automatic optimization, model, provider, route, or registration action.
