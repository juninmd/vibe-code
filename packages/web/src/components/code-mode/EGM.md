# Code Mode Transcript Utilities

## Overview

Parses code-mode conversation content for presentation.

## Interface

- Transcript utilities strip ANSI escapes, build messages, group activity and derive a session label. `[chat.ts:stripAnsi]` `[chat.ts:buildChatItems]` `[chat.ts:groupChatActivity]` `[chat.ts:sessionLabel]`

## Invariants

- Transcript conversion operates on supplied task and log records. It orders logs by parsed timestamps, groups adjacent stdout and stderr lines, and caps the transcript at 500 items. `[chat.ts:buildChatItems]`

## Side Effects

- None.

## Verification

- This directory has no dedicated test file; use `bun run --filter @vibe-code/web typecheck` from the repository root.
