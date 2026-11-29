# Web API Client

## Overview

Provides the browser's typed HTTP boundary to the server.

## Interface

- `client.ts`: exports `api`, `ApiError`, API-key storage helpers, and `installApiKeyFetch`.
- `api.auth`, `api.integrations`, `api.customProviders`, `api.repos`, `api.tasks`, `api.engines`, `api.terminal`, and `api.settings` expose request groups. [client.ts: `api`]

## Invariants

- Requests use same-origin credentials, a 30-second abort timeout, and decode the response `data` envelope. HTTP, invalid JSON, timeout, and network failures become `ApiError`. [client.ts: `request`]
- The optional bearer key is read from local storage; the fetch wrapper only adds it to relative `/api` requests lacking Authorization. [client.ts: `getApiKey`, `installApiKeyFetch`]

## Side Effects

- Sends HTTP requests and reads/writes the optional key in browser local storage. [client.ts: `request`, `getApiKey`, `setApiKey`]

## Verification

- Run `bun run --filter @vibe-code/web test -- src/api/api-key-fetch.test.ts` from the repository root.
