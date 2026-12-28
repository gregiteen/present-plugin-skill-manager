---
type: runtime component
title: Agent Runtime
description: Core system for managing agent execution, skill optimization, and workspace monitoring in the OpenWiki platform.
tags: [runtime, agent, optimization]
sources:
  - id: openwiki-source-58de4db3dffc9865037d08b3
    resource: repo://src/gap.mjs
  - id: openwiki-source-027650cd864e813501721b01
    resource: repo://src/watch.mjs
generated: { by: "openwiki/0.7.3", at: "2026-11-09T22:07:16.215Z" }
verified:
  - by: openwiki/0.7.3
    at: 2026-11-13T00:31:42.669Z
---

# Agent Runtime

The Agent Runtime is the core system responsible for managing agent execution, skill optimization, and workspace monitoring in the OpenWiki platform. It provides the infrastructure for handling skill gaps, optimizing skills, and monitoring changes in the workspace.

## Key Responsibilities

1. **Skill Gap Handling**: The runtime processes requests to research and address skill gaps, ensuring that the platform can dynamically adapt to new requirements.
2. **Skill Optimization**: It optimizes skills based on configuration and runtime constraints, ensuring efficient execution.
3. **Workspace Monitoring**: The runtime monitors the workspace for changes, triggering optimizations and updates as needed.

## Components

### Gap Handler

The `handleGap` function is the entry point for processing skill gap requests. It validates the input, dispatches the research task, and manages the lifecycle of the gap resolution process.

```mermaid
graph TD
  A[Gap Request] --> B[Validate Input]
  B --> C[Dispatch Research Task]
  C --> D[Update Status]
  D --> E[Return Result]
```

### Watch Service

The `watchRoots` function monitors the workspace for changes, debouncing filesystem events to avoid excessive processing. It triggers optimizations when changes are detected in authorized packages.

```mermaid
graph TD
  A[Filesystem Event] --> B[Debounce]
  B --> C[Scan Directory]
  C --> D[Trigger Optimization]
```

### Core Runtime

The `start` function initializes the core runtime, loading necessary modules and setting up the watch service. It ensures that the runtime is properly configured and ready to handle requests.

```mermaid
graph TD
  A[Load Core Modules] --> B[Initialize Plugin]
  B --> C[Validate Config]
  C --> D[Start Watch Service]
```

## Lifecycle

The Agent Runtime follows a well-defined lifecycle:

1. **Initialization**: The runtime loads core modules and validates the configuration.
2. **Execution**: It processes gap requests and monitors the workspace for changes.
3. **Shutdown**: The runtime gracefully stops all services and cleans up resources.

## Error Handling

The runtime includes robust error handling to manage failures during gap resolution and workspace monitoring. Errors are logged and reported to ensure transparency and facilitate debugging.

## Configuration

The runtime is configured via the `optimizer_config` in the plugin record, which specifies:

- **Workspace Roots**: Directories to monitor for changes.
- **Auto-Apply**: Whether optimizations should be applied automatically.
- **Max Tokens**: The maximum number of tokens allowed for optimized skills.

## Integration

The Agent Runtime integrates with other core components, such as the plugin system and the skill optimizer, to provide a seamless experience for managing and optimizing skills.
