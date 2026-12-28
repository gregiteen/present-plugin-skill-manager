---
type: system
title: Ingest Engine
description: Handles the ingestion and management of skills (specialized capabilities) into the system, ensuring atomicity and validation.
tags: [skills, ingestion, validation, file-operations]
sources:
  - id: openwiki-source-c1d73cb19745ee3b990630fd
    resource: repo://src/ingest-engine.mjs
generated: { by: "openwiki/0.7.3", at: "2026-11-09T22:07:16.215Z" }
verified:
  - by: openwiki/0.7.3
    at: 2026-11-13T00:31:42.669Z
---

## Ingest Engine

The Ingest Engine is responsible for managing and ingesting skills into the system. Skills are specialized capabilities or domain-specific knowledge that users or systems can leverage. The engine ensures safe, atomic, and validated ingestion of these skills.

### Key Responsibilities

1. **Skill Ingestion**:
   - Ingests skills from IDE or other sources.
   - Validates skill identifiers (`skillId`) and metadata (e.g., `SKILL.md`).
   - Detects and handles collisions with existing skills.

2. **File Operations**:
   - Copies directories recursively (`copyDirSync`) and traverses files (`walk`).
   - Generates fingerprints (`fingerprint`) to detect changes in skill content.

3. **Safety and Atomicity**:
   - Uses lock files (`publishSkill`) for safe, atomic operations.
   - Validates file and directory states (`lstatIfPresent`).

4. **Registration**:
   - Registers ingested skills with the system if configured (`ingestIdeSkills`).

### Integration

The Ingest Engine primarily interacts with:
- The [Agent Runtime](../architecture/agent-runtime.md) for managing active skills.
- File systems for skill storage and retrieval.

### Mechanisms

- **Atomic Publishing**:
  - Uses temporary directories and lock files to ensure atomicity (e.g., `publishSkill`).
- **Validation**:
  - Validates skill identifiers (regex) and metadata (frontmatter) before ingestion.

### Error Handling

- Reports collisions (`collisions`) and errors (`errors`) during ingestion.
- Skips duplicates and preserves existing valid skills.

### Configuration and Operations

- **Target Directory**: By default, skills are stored in `~/.agent/skills`.
- **Dry Run**: Supports dry-run mode to simulate ingestion.
