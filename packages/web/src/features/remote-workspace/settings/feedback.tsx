import { useQuery } from "@tanstack/react-query";
import type { UpdateSettingsRequest } from "@vibe-code/shared";
import { useState } from "react";
import { api } from "../../../api/client";

export function ErrorNotice({ error }: { error: unknown }) {
  return error ? (
    <p className="rw-alert" role="alert">
      {error instanceof Error ? error.message : String(error)}
    </p>
  ) : null;
}
export function useAction() {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState("");
  const run = async (id: string, work: () => Promise<unknown>, success: string) => {
    if (busy) return;
    setBusy(id);
    setError(null);
    setNotice("");
    try {
      await work();
      if (success) setNotice(success);
    } catch (error) {
      setError(error);
    } finally {
      setBusy("");
    }
  };
  return { busy, error, notice, run, setNote: setNotice };
}

/** Server settings plus a save action, shared by every Settings section. */
export function useServerSettings() {
  const query = useQuery({
    queryKey: ["prototype-settings"],
    queryFn: api.settings.get,
    retry: false,
  });
  const action = useAction();
  const save = (data: UpdateSettingsRequest, reset?: () => void) =>
    action.run(
      "save",
      async () => {
        await api.settings.update(data);
        reset?.();
        await query.refetch();
      },
      "Configuração salva no servidor."
    );
  return { query, action, save };
}

export function ActionFeedback({
  action,
  error,
}: {
  action: ReturnType<typeof useAction>;
  error?: unknown;
}) {
  return (
    <>
      <ErrorNotice error={error || action.error} />
      {action.notice && (
        <p role="status" className="rw-success">
          {action.notice}
        </p>
      )}
    </>
  );
}
