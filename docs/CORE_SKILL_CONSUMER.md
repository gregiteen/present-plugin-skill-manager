# Core skill consumer contract

Skill Manager owns global and repository-scoped skills. Global skills can be
selected in any project when relevant, including when their canonical source
lives in an owner checkout. Repository-scoped skills are eligible only in
their own repository. Installing or bundling a package preserves its scope.

## Core release projection

Pin an exact published `tr-plugin-skill-manager` npm version in the Core build
and record its package integrity and the expected projection revision.
The build uses the public `tr-plugin-skill-manager/bundled-skills` entrypoint.
It needs no sibling checkout, configured brain, mesh node or registry.

```js
import {
  bundledSkillManifest,
  projectBundledSkills,
  verifyBundledProjection,
} from 'tr-plugin-skill-manager/bundled-skills';

const manifest = bundledSkillManifest();
if (manifest.revision !== expectedOwnerRevision) {
  throw new Error('Skill Manager release revision differs from the build pin');
}
projectBundledSkills(absoluteNewStagingRoot, expectedOwnerRevision);
verifyBundledProjection(absoluteNewStagingRoot, expectedOwnerRevision);
```

The manifest has `schema: 1`, the fixed `prefix: "scaffold/.agent/skills"`, a
projection `revision`, and four `skills`. Each skill has `skillId`, global
`scope`, `revision`, and ordered `files` with relative `path`, numeric Unix
`mode` and SHA-256 `sha256`. Review source changes at the owner before changing
the pin. The Core build overlays only those verified manifest paths in a fresh
release staging tree. Core supplies adjacent bootstrap state templates and
plugin runtimes through its existing build inputs. Keep consumer-specific
wrappers, IDE copies and install records outside the release overlay.

The baseline preserves 120 regular public Git blobs from Core commit
`fc440795a4e88fdbbccc2cee586a11a0424397f7`. It excludes nested Core plugins,
vault seeds and Git housekeeping files. Skill Manager is the source of truth
for future changes. Core keeps its scaffold path layout for existing consumers.

## Task selection and binding

Load active runtime module `task-skills` through the host's usual plugin loader.
Call `resolveTaskSkills({query, actions, projectRoot})`. A ready result with
an empty `skills` array means no skill fits. Action labels and generic words
provide no evidence of fit. Preserve unavailable and conflict diagnostics
instead of substituting an unrelated skill.

Passive reads do not require the node elected for optimization and canonical
writes. This slice still requires a local Skill Manager configuration with
authorized source roots and a readable native skill registry. A consumer
machine that only has the release projection has no automatic registration
or projection-only lookup in this slice.

A single-layer skill is `{skillId, scope, source, content}`. A layered skill
has the same top-level global fields for compatibility, plus ordered
`layers: [{scope, source, content}]` containing global and repository entries.
Render each layer once in that order. Each source has its own path, revision,
and file manifest. Bind both path and revision pairs in preflight as separate
entries under the same logical skill ID. Verify the byte hash of each
`SKILL.md` item against its content and recompute its manifest revision as
SHA-256 of the JSON file array. During preflight, `source.view` equal to
`repository-layer` means filter the top-level `core/` subtree from the native
package snapshot before computing the separate repository revision.

The owner automatically refreshes native adopted `core/` install records
after a canonical global edit if the existing shared layer matches its
recorded hash. It preserves repo-authored files and does not treat a discovered
same-name copy as an adopted install. An immutable platform distribution uses
Core's guarded `refresh-platform` protocol. Until that reader accepts the
owner manifest, the owner reports `platform-release-required` for those copies.
Unsupported, stale or divergent projections return explicit evidence.

## Lessons handoff

Call `submitLessonPlacement({id, target, placement, evidence, directive})`
with an evidence-backed placement, a canonical path resolved through the
owner and a target containing skill ID, delivery scope and expected revision.
The owner returns a typed outcome and `receiptId` for accepted requests.
Submission saves an intake receipt. A reviewer supplies an exact replacement
through `skill-manager lesson-apply <receiptId> --patch <file>`. It uses the
agent update path to preserve authored content and scope, then records source
and projection evidence. An identical replacement records `duplicate`.
A stale revision or a conflicting edit records `conflict`.
