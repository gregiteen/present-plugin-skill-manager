# Skill Manager

The Total Recall daemon watches configured skill roots and optimizes changed
packages after a short debounce. A daily sweep at 03:00 in the node's local
time remains as a backstop. Both paths stay idle until the
SSSS plugin record explicitly selects the current mesh node. Node identities,
skill roots and repository ownership are instance configuration.

Install on the intended node with `total-recall plugin install skill-manager`.
Create a configuration file on that node:

```json
{
  "node": "build-box",
  "autoApply": false,
  "maxTokens": 900,
  "roots": [{ "path": "/absolute/skills/root", "scope": "global" }]
}
```

For a repository skill root use `scope: "repository"` and an explicit
`repoRoot`. Run `total-recall skill-manager configure <file>` there, using
`total-recall mesh exec <node> '<command>'` for remote control. Configuration,
last results and schedule slots persist through SSSS operations. `status`
reports them, the last change run and gap requests. `audit` inspects without
applying. `optimize` follows `autoApply`. Restart the managed daemon after
configuration changes so the watch uses the new roots. The watch needs a host
with the `runtime.daemon` plugin lifecycle, also used by Automations.

```sh
total-recall skill-manager optimize --package /absolute/skills/root/example --json
```

The package operation accepts one regular package in an authorized root. It
preserves cache entries for other packages. Skill write owners can call this
operation after install or deploy. IDE intake calls it after registration.
The watch catches file saves and new packages, including support-file changes.
It serializes runs, checks node selection and activation, and records failures.
An unavailable filesystem watch is reported. The daily sweep remains available.

Only changed packages are reprocessed; changes to references or configuration
invalidate cached results. Automatic application is lossless: retained source,
reference hashes and essential rules remain available. Ambiguous boundaries,
ownership mismatch, symlinks or changed optimized instructions need review.
There is no model-generated rewrite or implicit traversal of other repositories.
The daemon records actual command exits, including review (2) and errors (1).

For IDE intake, add `ingestion` to the configuration. Set `targetDir` to the
authorized global skill root and `sources` to entries with an explicit IDE
`name`, `kind` (`builtin` or `custom`) and absolute `path`. Use distinct
source and target directories on the selected node.

```sh
total-recall skill-manager discover-ide --json
total-recall skill-manager ingest-ide --json
total-recall skill-manager ingest-ide-apply --revision <preview-revision> --json
```

Discovery and preview read authorized packages. Apply copies only new packages
and invokes `total-recall skill register <path> --global` for each accepted
package. A package with different content at the same name is reported as a
collision. A registration error leaves a copied package available for retry and
returns a failed result. Review source trust before accepting executable skills.

## Update a registered skill

Run these commands on the configured node. For a repository source, use
`--scope repository --repo /absolute/repository` on each command.

```sh
total-recall skill-manager export example --scope global --json
total-recall skill-manager update example --scope global --patch edit.json --json
total-recall skill-manager update-apply example --scope global --patch edit.json --json
```

Export returns the exact SKILL.md in `content`, the canonical path in
`source.path`, and the portable file manifest and its SHA-256 revision in
`source.files` and `source.revision`. The manifest uses the native registry's
portable package boundaries and includes each file's path, mode and SHA-256
hash. Use that revision in the JSON patch:

```json
{
  "expectedRevision": "<source.revision from export>",
  "provenance": "docs/projects/in-progress/EXAMPLE/EXAMPLE_PRD.md#usage",
  "before": "Review the current configuration.",
  "after": "Review the current configuration and record the selected scope."
}
```

Omit `path` to edit `SKILL.md`, or set it to an existing authored text file's
exact package-relative path from `source.files`, such as `prompts/08-verify.md`.
The selected scope determines the source or layer. The command rejects traversal,
symlinks and Core-managed paths.

Preview returns the matched path and text, replacement and proposed revision.
Apply rechecks the whole source revision, saves the exact replacement and refreshes
the native registry fingerprint. It preserves frontmatter, managed blocks and
bytes outside the proposed edit. A stale revision returns `STALE_REVISION` with a
nonzero exit. Export the current source and review the change again.

Receipts report observed install-map projections. A `linked` entry points to
the canonical source. A `stale` copy needs publication, a `different` copy
needs review, and missing or unreadable entries are reported explicitly.
Preview evaluates copies against its proposed revision. Apply refreshes verified
adopted shared layers and preserves the authored repository layers. Immutable
platform projections require a separate release.

## Bump a skill version

```sh
total-recall skill-manager version-preview example --scope global --version 1.2.7 --expected-revision <source.revision> --json
total-recall skill-manager version-apply example --scope global --version 1.2.7 --expected-revision <source.revision> --provenance "Release 1.2.7" --json
```

Use the installed terminal commands with the revision from canonical `export`.
For repository scope, supply `--scope repository --repo <absolute path>`.
The operation updates `metadata.version` when present, uses the top-level
`version` when it is the only version field, and adds `metadata.version` when
neither exists. Strict SemVer is required. Equal precedence, including a change
only to build metadata, returns `unchanged` without a write or receipt. A lower
version returns `VERSION_DOWNGRADE`. A malformed version returns `INVALID_VERSION`.
Other fields and the managed shared layer are protected by `PROTECTED_CONTENT`.
Export again and review the edit if you receive `STALE_REVISION`.
If the canonical files differ from the registered hash, the change is refused
with `SOURCE_DRIFT`. Review the package and its registration before applying.

Preview returns the version before and after, the proposed revision and refusal
reasons without writing. Provenance is optional for preview and required for
apply. Apply uses the same lease, atomic replacement and rollback as
`update-apply`. The receipt is committed with the registry hash and can be
read back in the `receipts` array on a later `export`.

### Changelog

- 1.2.7 adds revision-checked `version-preview` and `version-apply`, with
  version-only YAML edits and durable receipts available through `export`.

## Quick start

Run these commands with the installed Total Recall CLI. Audit skills under explicitly authorized roots.

### First workflow

```sh
total-recall skill-manager status --json
```

Check whether the owner has configured optimization. The screenshot shows only the boolean configuration status.

[Local CLI screenshot](docs/projects/in-progress/SKILL_MANAGER_QUICKSTART/quickstart.png) · [Project tracker](docs/projects/in-progress/SKILL_MANAGER_QUICKSTART/SKILL_MANAGER_QUICKSTART_PROJECT_TRACKER.md)

### Practical workflow

On the configured node, run `total-recall skill-manager audit --json` after confirming the roots in the owner’s configuration. Inspect reported package statuses and counts before choosing any edits. For configured IDE sources, `total-recall skill-manager discover-ide --json` lists detected packages without importing them.

A substantive audit needs the selected node and authorized roots. `optimize`, `configure`, and `ingest-ide-apply` change state. `gap` can dispatch a Metaharness research task.

## Skill gaps

Add an optional `gap` object to the configuration to select an authenticated
Metaharness agent and an existing workspace:

```json
{
  "agent": "<installed agent id>",
  "workspace": "/absolute/research/workspace"
}
```

```sh
total-recall skill-manager gap "<topic>" --evidence "<session reference>" --json
```

The operation records the request and checks the router's authorized skill
catalog. Metaharness checks the advisory match during research, reads official
sources with read permission, and returns cited research
and SKILL.md content. The plugin validates the draft and computes a dry-run
optimization plan. It stores the content as a `review` draft in its SSSS
record. It does not create or register an active skill. Review and install
through the normal skill owner after approval. Dispatch failures, invalid
drafts and missing gap configuration leave a `failed` request with its evidence.
Quota queues leave a `queued` request with the Metaharness queue ID. Use
Metaharness to inspect that job; a queued job is not a completed draft.
Real-machine configuration and a live change-run receipt remain operator work.

Optional navigation: `total-recall skill-manager route "task" --repo /absolute/repository`
on the selected node returns one advisory skill name. Run the normal context
command independently for required instructions; this suggestion cannot admit
or remove rules and does not automatically change IDE context.

Add an explicit `decision` object to the existing configuration to enable the
installed decision capability's raw client, without another decision skill:

```json
{
  "plugin": "decision", "module": "src/client.mjs", "export": "requestDecision",
  "model": "<configured model identifier>", "endpoint": "https://decision.example/path",
  "secretKey": "<Auth-managed credential name>", "confidence": 0.8, "fit": 0.8,
  "timeoutMs": 10000, "maxBytes": 8000
}
```

The example gates need calibration for your catalog. Model, endpoint, plugin
module and credential name are instance configuration. No credential value is
stored here. Only task and authorized name/description metadata go outbound;
repository ownership is checked first. Choice proposes a label, then Noul checks
its fit. Invalid answers, low certainty, missing capability/key, budget overflow
or network failures preserve deterministic name/description matching. A valid
`none` answer returns no suggestion. Successful advice caches for five minutes
by task, repository, content, client and config hashes; failures are retried.
The existing client's alternate endpoint is disabled because its schema differs.

## Install in Total Recall

Install with `total-recall plugin install <git URL of this repository>`. The installed host supplies the plugin store, mesh placement and optimizer. The current manifest does not declare a standalone application brick.

The [Skill Manager project tracker](docs/projects/in-progress/SKILL_MANAGER_MODERNIZATION/SKILL_MANAGER_MODERNIZATION_PROJECT_TRACKER.md) and [IDE ingestion tracker](docs/projects/in-progress/IDE_SKILL_INGESTION/IDE_SKILL_INGESTION_PROJECT_TRACKER.md) record runtime and CLI prerequisites for the card.

## Using this from an agent

Send work here to audit or optimize skills, to research a skill gap, or to find
which skill fits a task. Optimization runs only on the configured node.

```bash
total-recall skill-manager status
total-recall skill-manager audit
total-recall skill-manager route "<task>"
total-recall skill-manager optimize
total-recall skill-manager gap "<topic>" --evidence "<session reference>"
```

This plugin owns no raw commands.
