# Remote Workspace

## Overview

Implements the primary workspace: conversational sessions, terminals and diffs, project selection, settings and resource management, and operator surfaces.

## Subdirectories & Boundaries

- [surfaces](./surfaces/EGM.md) - task board, terminal inventory, and 3D office.

## Interface

- `RemoteWorkspace.tsx` (`RemoteWorkspace`): composes navigation, sessions, project picker, management views, and operator surfaces. [RemoteWorkspace.tsx: `RemoteWorkspace`]
- `useRemoteWorkspace.ts` (`useRemoteWorkspace`): shared session/project/engine/model state and server actions. [useRemoteWorkspace.ts: `useRemoteWorkspace`]
- `WorkspaceViews.tsx`: conversation, terminal, changes, session overview, and pull-request UI. [WorkspaceViews.tsx: `Conversation`, `TerminalView`, `ChangesView`, `PullRequestActions`, `SessionOverview`]
- `ManagementViews.tsx`: skills, plugins, agents, settings, and connected project management. [ManagementViews.tsx: `ManagementViews`]
- `McpConnections.tsx`: MCP connection management and auth notice. [McpConnections.tsx: `McpConnections`, `McpAuthNotice`]
- `model.ts`: maps server task/repository records to workspace view models and defines demo data. [model.ts: `Session`, `Project`, `sessionFromTask`, `projectFromRepo`]

## Invariants

- Server sessions are backed by task data; demo mode uses client-side state and simulated replies. [useRemoteWorkspace.ts: `send`, `changeSource`]
- New sessions include the chosen repository and base branch. Engine resume support gates automatic launch; supervised tags are added only for supported OpenCode sessions. [useRemoteWorkspace.ts: `send`]
- Model lists are requested from the selected engine/provider instead of being a fixed client catalog. [useRemoteWorkspace.ts: engine/model queries; `../../api/client.ts`: `api.engines`]
- UI actions expose loading/error/result states through local action state and query state. [ManagementViews.tsx: `useAction`; McpConnections.tsx: `McpConnections`]

## Side Effects

- Creates and controls server tasks, sends conversation messages, changes repository defaults, starts pull-request requests, and requests MCP/provider/repository data. [useRemoteWorkspace.ts: `send`, `stop`, `saveProjectDefault`, `createPullRequest`; ManagementViews.tsx: views]
- Stores composer drafts and local session preferences in browser storage. [RemoteWorkspace.tsx: `draftStore`; useRemoteWorkspace.ts: `preferences`]

## Verification

- Run `bun run --filter @vibe-code/web test` from the repository root.
