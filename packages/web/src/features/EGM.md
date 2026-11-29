# Web Features

## Overview

Groups user-facing authentication and remote workspace features.

## Subdirectories & Boundaries

- [auth](./auth/EGM.md) - login and OAuth/API-key entry.
- [remote-workspace](./remote-workspace/EGM.md) - sessions, management views, and operator surfaces.

## Invariants

- Authentication and workspace access are separate stages: `App` only renders the workspace after the auth response reports an authenticated user. [../App.tsx: `App`]

## Side Effects

- Feature components call the API client and browser navigation/storage through their respective boundaries.

## Verification

- Run `bun run --filter @vibe-code/web test` from the repository root.
