# 3D Office Components

## Overview

Builds the Three.js office scene used to visualize open CLI sessions.

## Interface

- `useOfficeScene.ts` (`useOfficeScene`): React hook that owns the scene canvas and returns selection and appearance controls. [useOfficeScene.ts: `useOfficeScene`]
- `scene.ts`, `room.ts`, `station.ts`, `character.ts`: scene, room, desk, and character construction. [scene.ts, room.ts, station.ts, character.ts: exported declarations]
- `environments.ts`, `skins.ts`: environment and avatar options. [environments.ts, skins.ts: exported declarations]
- `demo.ts`: local demonstration sessions. [demo.ts: `DEMO_SESSIONS`]

## Invariants

- The scene uses the supplied session list; appearance selection is constrained to declared environment and skin identifiers. [useOfficeScene.ts: `useOfficeScene`; environments.ts: `isEnvironment`; skins.ts: `isAvatarSkin`]

## Side Effects

- Creates and animates a WebGL/Three.js scene and disposes renderer resources when the hook unmounts. [useOfficeScene.ts: `useOfficeScene`]

## Verification

- Run `bun run --filter @vibe-code/web typecheck` from the repository root.
