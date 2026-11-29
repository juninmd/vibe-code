# Progressive Web App Integration

## Overview

Registers the browser service worker when the web app runs outside the native shell.

## Interface

- `register.ts` (`registerServiceWorker`): registers the production service worker and handles registration failures. [register.ts: `registerServiceWorker`]

## Invariants

- Registration is skipped in development and when service workers are unsupported. [register.ts: `registerServiceWorker`]

## Side Effects

- Calls the browser Service Worker API and logs registration failure. [register.ts: `registerServiceWorker`]

## Verification

- Run `bun run --filter @vibe-code/web typecheck` from the repository root.
