# Web Utilities

## Overview

Contains small shared formatting helpers.

## Interface

- `relative-time.ts` (`formatRelativeTime`): formats an input timestamp for recent-activity display. [relative-time.ts: `formatRelativeTime`]

## Invariants

- Formatting is deterministic for the supplied timestamp and optional `now` argument. [relative-time.ts: `formatRelativeTime`]

## Side Effects

- None.

## Verification

- Run `bun test packages/web/src/utils/relative-time.test.ts` from the repository root. The Vitest configuration excludes these Bun tests.
