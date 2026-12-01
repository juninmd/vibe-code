import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";
import type { Workspace } from "./workspaceTypes";

/** Branch diff summary; one query shared by the Changes tab and the publish button. */
export function useSessionDiff(workspace: Workspace) {
  return useQuery({
    queryKey: ["unified-prototype", "diff", workspace.selected?.id],
    queryFn: () => api.tasks.diff(workspace.selected?.id ?? ""),
    enabled:
      !!workspace.selected?.conversational &&
      workspace.selected.reviewAvailable !== false &&
      !!workspace.selected?.branch &&
      workspace.selected.branch !== "—",
    retry: false,
    refetchInterval: 5_000,
  });
}
