import { describe, expect, it } from "bun:test";
import type { Repository, WsServerMessage } from "@vibe-code/shared";
import { BroadcastHub } from "./broadcast";

// A socket as index.ts upgrades it: the workspace comes from the session, and
// `accountScoped` marks a signed-in account (operator/API-key sockets are not).
function socket(hub: BroadcastHub, data: Record<string, unknown>) {
  const sent: Array<Record<string, unknown>> = [];
  const ws = { data, send: (raw: string) => sent.push(JSON.parse(raw)) };
  hub.addClient(ws as never);
  return sent;
}

const repoEvent = (workspaceId: string) =>
  ({
    type: "repo_updated",
    repo: { id: "repo-a", name: "a", workspaceId } as unknown as Repository,
  }) as WsServerMessage;

describe("workspace scoping of broadcasts", () => {
  it("does not deliver another workspace's events to an account socket with no workspace yet", () => {
    const hub = new BroadcastHub();
    const owner = socket(hub, { workspaceId: "ws-a", authenticated: true, accountScoped: true });
    const lazy = socket(hub, {
      workspaceId: null,
      authenticated: true,
      authEnabled: true,
      accountScoped: true,
    });

    hub.broadcastAll(repoEvent("ws-a"));

    expect(owner).toHaveLength(1);
    expect(lazy).toHaveLength(0);
  });

  it("keeps delivering everything to operator (API key) sockets with no workspace", () => {
    const hub = new BroadcastHub();
    const operator = socket(hub, { workspaceId: null, authenticated: true, authEnabled: true });

    hub.broadcastAll(repoEvent("ws-a"));

    expect(operator).toHaveLength(1);
  });
});
