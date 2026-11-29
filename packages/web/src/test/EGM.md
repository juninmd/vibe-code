# Web Test Setup

## Overview

Provides shared Vitest setup for DOM-based tests.

## Interface

- `setup.ts`: imports Testing Library's Vitest DOM matchers. [setup.ts: module imports]

## Invariants

- This setup module is test infrastructure and is not imported by the production application entry point. [vite.config.ts: test setup; `../main.tsx`: application entry]

## Side Effects

- Registers `@testing-library/jest-dom` matchers in the Vitest environment. [setup.ts: module import]

## Verification

- Run `bun run --filter @vibe-code/web test` from the repository root.
