# Shared Components

## Overview

Contains task-terminal and error-boundary components, plus code-mode and Three.js office support.

## Subdirectories & Boundaries

- [code-mode](./code-mode/EGM.md) - message transcript parsing for code-mode display.
- [office3d](./office3d/EGM.md) - 3D office scene, environments, characters, and demo sessions.

## Interface

- `TaskTerminal.tsx` (`TaskTerminal`): xterm terminal view and imperative sizing interface. [TaskTerminal.tsx: `TaskTerminal`, `TaskTerminalHandle`]
- `ErrorBoundary.tsx` (`ErrorBoundary`): catches render errors at the React subtree boundary. [ErrorBoundary.tsx: `ErrorBoundary`]

## Invariants

- `TaskTerminal` connects only when its `connected` prop is true and reports terminal data through its supplied callbacks. [TaskTerminal.tsx: `TaskTerminal`]

## Side Effects

- Creates and disposes xterm resources and listeners; sends user-entered terminal input via the supplied callback. [TaskTerminal.tsx: `TaskTerminal`]

## Verification

- Run `bun run --filter @vibe-code/web test -- src/components/TaskTerminal.test.tsx` from the repository root.
