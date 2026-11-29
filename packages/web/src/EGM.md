# Web Application Source

## Overview

Contains the browser/native React application and its UI, API, state, and operator surfaces. `main.tsx` composes providers and platform adapters; `App.tsx` selects authentication or the remote workspace.

## Subdirectories & Boundaries

- [api](./api/EGM.md) - typed HTTP client and API-key handling.
- [components](./components/EGM.md) - shared React components, terminal, and office visualization.
- [features](./features/EGM.md) - authentication and remote workspace product flows.
- [hooks](./hooks/EGM.md) - WebSocket, terminal, session, and media-query hooks.
- [native](./native/EGM.md) - Capacitor server setup and native URL/fetch routing.
- [pwa](./pwa/EGM.md) - browser service worker registration.
- [theme](./theme/EGM.md) - theme state and sound integration.
- [ui](./ui/EGM.md) - reusable presentation primitives.
- [utils](./utils/EGM.md) - small shared formatting helpers.

## Local Interface & Invariants

- `main.tsx` installs the native fetch adapter before the API-key fetch wrapper, then renders the app under React Query and theme providers. [main.tsx: module bootstrap]
- `App.tsx` checks auth before loading the remote workspace. [App.tsx: `App`]
- `test` holds Vitest setup rather than product runtime behavior. [test/setup.ts: test setup]

## Side Effects

- Browser mode registers the service worker; native mode can show server setup before rendering the app. [main.tsx: `registerServiceWorker`, `needsServerSetup`]

## Verification

- Run `bun run --filter @vibe-code/web typecheck` and `bun run --filter @vibe-code/web test` from the repository root.
