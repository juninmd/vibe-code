# Web Hooks

## Overview

Encapsulates browser media state and server-backed task, session, and terminal streams.

## Interface

- `useWebSocket.ts` (`useWebSocket`): reconnecting WebSocket with task subscriptions, a bounded outbound queue, and ping/pong health checks. [useWebSocket.ts: `useWebSocket`]
- `useTerminalSocket.ts` (`useTerminalSocket`), `terminalBus.ts`: terminal frame subscription and in-process event fan-out. [useTerminalSocket.ts: `useTerminalSocket`; terminalBus.ts: exported declarations]
- `useTerminals.ts` (`useTerminals`): polls live server terminals and exposes task lookup. [useTerminals.ts: `useTerminals`]
- `useSessions.ts` (`useSessions`): polls the server projection of local CLI session stores. [useSessions.ts: `useSessions`]
- `useExternalTerminal.ts` (`useExternalTerminal`): controls a terminal for an external CLI session. [useExternalTerminal.ts: `useExternalTerminal`]
- `useMediaQuery.ts` (`useMediaQuery`): subscribes to a media query. [useMediaQuery.ts: `useMediaQuery`]

## Invariants

- WebSocket subscriptions are replayed after reconnect, and queued outbound frames are capped at 50. [useWebSocket.ts: `replaySubscriptions`, `drainQueue`, `send`]
- Polling hooks stop their timers when disabled or unmounted. [useSessions.ts: `useSessions`; useTerminals.ts: `useTerminals`]

## Side Effects

- Opens/reconnects WebSockets and starts/stops interval timers for server polling. [useWebSocket.ts: `useWebSocket`; useSessions.ts: `useSessions`; useTerminals.ts: `useTerminals`]
- Publishes received terminal events to registered in-process listeners. [useTerminalSocket.ts: `useTerminalSocket`; terminalBus.ts: exported declarations]

## Verification

- Run `bun run --filter @vibe-code/web test` from the repository root.
