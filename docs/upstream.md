# Upstream references and open candidates

Where the design ideas came from, and what is still worth porting. Every item
below is a reference, not a dependency: nothing here is vendored, and no code,
name, or brand was copied from these projects.

## Projects we follow

| Project | License | What we take |
| --- | --- | --- |
| [T3 Code](https://github.com/pingdotgg/t3code) | MIT | Control-plane shape (one server, many clients), timeline/work log, composer, checkpoints, OpenCode protocol handling |
| [Paseo](https://github.com/getpaseo/paseo) | Apache-2.0 | Presence-aware attention, composer recall, design rulebook |
| [Orca](https://github.com/stablyai/orca) | MIT | Worktree-per-task review flow, diff-line comments back to the agent, git/PR actions from the diff |
| [Paperclip](https://github.com/paperclipai/paperclip) | — | Grok and ACP adapters, cost safety, workspace diff |
| [Multica](https://github.com/multica-ai/multica) | — | Mention expansion, issue guards, autopilot admission control |
| [Superset](https://github.com/superset-sh/superset) | — | Workspace setup scripts (deliberately not adopted: a cloned repo must not run shell before the agent) |
| [no-mistakes](https://github.com/kunchenguid/no-mistakes) / [gnhf](https://github.com/kunchenguid/gnhf) | — | Validation loops and agent-quality heuristics |

What was actually adopted, and where, is tracked in
[t3-paseo-port.md](t3-paseo-port.md).

## Open candidates

Ordered by value per unit of risk. None of these is started.

1. **Cost and token dashboard.** Aggregate per-model token usage into
   `agent_runs`, then show cost per session and per project. Today the cost
   arrives per step and is not accumulated for reporting.
2. **Collision-safe bare repository names.** `repos/<name>.git` collides when
   two different remotes end in the same repository name. A
   `host+owner+name` encoding with fallback lookup fixes it without a
   migration break.
3. **Mention expansion.** Turn `#<task-id>` in a prompt, comment, or log into a
   link, skipping inline code, fenced blocks, and existing links.
4. **Static skill validator.** Detect duplicate command names and file
   overrides across skills at boot instead of when an agent trips on them.
5. **Duplicate-session guard.** Two identical prompts submitted at the same
   time create two worktrees; a normalized-title lock key would refuse the
   second.
