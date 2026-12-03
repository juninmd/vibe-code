# OpenCode 2.x

The installed CLI decides how a turn runs. `opencode --version` is probed once
per binary and cached for the process.

| CLI | Transport | What works |
| --- | --- | --- |
| 1.x | `opencode serve` + SDK (default) | Streaming, `/compact`, slash commands, permission approvals, questions, rewind |
| 2.x | `opencode run --format json` (automatic) | The turn itself: prompt, tool calls, final answer, resume; no streaming, approvals or `/compact` |

`VIBE_OPENCODE_TRANSPORT=cli` forces `opencode run` on 1.x too; it never forces
serve on 2.x.

## Why

OpenCode 2.x moved its HTTP API under `/api` and changed the SSE envelope:

```text
1.x   POST /session                200   GET /event        data: {type, properties}
2.x   POST /api/session            200   GET /api/event    data: {id, type, data}
```

The published SDK (1.19.6, the only line on npm) speaks 1.x paths, so on 2.x
`session.create` answers 405 and the turn used to fail with
`OpenCode did not create a session`. Running the CLI is a real, working path —
`opencode run` accepts the same model, session and prompt.

What the engine does: probes the binary, keeps serve for 1.x, and for 2.x logs
`CLI 2.x detected: the serve transport speaks 1.x, so this turn uses opencode run.`
Settings → Modelos → Integração com o OpenCode shows the same conclusion as a
warning ("Transporte CLI (OpenCode 2.x)").

## What it costs on 2.x

- No live text: the answer appears when the CLI flushes it.
- No approval cards: permission mode falls back to full access for the turn (the
  log says so).
- `#variant` validation and `/compact` are skipped.
- Rewind/checkpoints still work: they are git worktrees, not CLI features.

Porting the 2.x protocol means the `/api` base path, the `{data}` response
envelope and the new event names in `opencode-serve/events.ts`; `events.ts` is
the file to change when that is worth doing.
