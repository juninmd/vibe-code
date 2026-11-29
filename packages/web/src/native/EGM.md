# Native App Integration

## Overview

Supports Capacitor startup by storing and applying the remote server URL.

## Interface

- `server-url.ts`: exports native detection, server URL storage, fetch routing, and WebSocket-origin helpers. [server-url.ts: exported declarations]
- `ServerSetup.tsx` (`ServerSetup`): lets the user enter and validate a server URL before app startup. [ServerSetup.tsx: `ServerSetup`]

## Invariants

- User-entered server addresses are normalized by adding `http://` when no HTTP(S) scheme is present; setup verifies the `/health` endpoint before persisting the value. [server-url.ts: `normalizeServerUrl`; ServerSetup.tsx: `connect`]
- Native setup blocks application rendering until a usable server URL is configured. [ServerSetup.tsx: `ServerSetup`; `../main.tsx`: `needsServerSetup`]

## Side Effects

- Reads/writes the server URL in native preferences/local storage and wraps fetch/WebSocket routing for the configured origin. [server-url.ts: `getServerUrl`, `setServerUrl`, `installNativeFetch`]

## Verification

- Run `bun run --filter @vibe-code/web test` from the repository root.
