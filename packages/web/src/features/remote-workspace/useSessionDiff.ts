import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";
import type { Workspace } from "./workspaceTypes";

/** Branch diff summary (or one turn's, with `turn`); one query shared by the Changes tab and the publish button. */
export function useSessionDiff(workspace: Workspace, turn = "") {
  return useQuery({
    queryKey: ["unified-prototype", "diff", workspace.selected?.id, turn],
    queryFn: () => api.tasks.diff(workspace.selected?.id ?? "", turn || undefined),
    enabled:
      !!workspace.selected?.conversational &&
      workspace.selected.reviewAvailable !== false &&
      !!workspace.selected?.branch &&
      workspace.selected.branch !== "—",
    retry: false,
    refetchInterval: 5_000,
  });
}
