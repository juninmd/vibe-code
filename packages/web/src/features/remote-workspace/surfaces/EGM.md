# Workspace Operator Surfaces

## Overview

Provides full-width operational views for tasks, terminals, and active CLI sessions.

## Interface

- `SurfaceViews.tsx` (`SurfaceViews`, `SURFACES`): routes the board, terminals, and lazy office views. [SurfaceViews.tsx: `SurfaceViews`, `SURFACES`]
- `BoardView.tsx` (`BoardView`): groups server tasks into lanes and moves/launches them. [BoardView.tsx: `BoardView`]
- `TerminalsView.tsx` (`TerminalsView`): combines live harness terminals and discovered external sessions. [TerminalsView.tsx: `TerminalsView`]
- `OfficeView.tsx` (`OfficeView`): lazy-loaded visualization of open sessions. [OfficeView.tsx: `OfficeView`]
- `ExternalTerminal.tsx` (`ExternalTerminal`): opens a terminal for an external CLI session and relays its socket output. [ExternalTerminal.tsx: `ExternalTerminal`]
- `board.ts`, `grouping.ts`: lane planning and session grouping helpers. [board.ts, grouping.ts: exported declarations]

## Invariants

- Board task mutations are available only with a server connection; moving a card to the in-progress lane launches its task. [BoardView.tsx: `BoardView`; board.ts: `planMove`]
- External sessions shown in the terminal inventory are restricted to active or idle records and capped at 40. [TerminalsView.tsx: `TerminalsView`]
- Office visualization limits displayed open sessions to 12. [OfficeView.tsx: `OfficeView`]

## Side Effects

- Board actions update or launch server tasks and refetch task data. [BoardView.tsx: `move`]
- Terminal and session hooks poll server state; external terminal controls may open or stop a terminal. [TerminalsView.tsx: `TerminalsView`; ExternalTerminal.tsx: `ExternalTerminal`]
- Office view creates a WebGL scene through `useOfficeScene`. [OfficeView.tsx: `OfficeView`]

## Verification

- Run `bun run --filter @vibe-code/web test` from the repository root.
