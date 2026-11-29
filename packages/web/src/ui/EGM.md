# Shared UI Primitives

## Overview

Reusable accessible controls and state indicators shared by web features.

## Interface

- `Button.tsx`, `Badge.tsx`, `EmptyState.tsx`, `Kbd.tsx`, `Skeleton.tsx`, `Spinner.tsx`, and `Tabs.tsx` export presentational components. [files: exported declarations]

## Invariants

- Components render from props and keep feature-specific data fetching outside this directory. [ui/*.tsx: component definitions]

## Side Effects

- None beyond React rendering and caller-provided event handlers. [ui/*.tsx: component definitions]

## Verification

- Run `bun run --filter @vibe-code/web typecheck` from the repository root.
