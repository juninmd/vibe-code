import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../../api/client";
import { Icon } from "../Icon";
import { imageProblem, PROBLEM_TEXT, withImageReferences } from "./imageAttachments";

interface Attached {
  id: string;
  path: string;
  preview: string;
  name: string;
}

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.readAsDataURL(file);
  });
}

/** Images waiting to go with the next message; `sessionId` is undefined before the first turn. */
export function useImageAttachments(sessionId: string | undefined) {
  const [items, setItems] = useState<Attached[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const live = useRef<Attached[]>([]);
  live.current = items;
  // Uploads in flight count toward the cap and keep `busy` on until the last one ends.
  const inFlight = useRef(0);

  useEffect(
    () => () => {
      for (const item of live.current) URL.revokeObjectURL(item.preview);
    },
    []
  );

  const add = useCallback(
    async (files: readonly File[]) => {
      if (!sessionId || !files.length) return;
      setError(null);
      setBusy(true);
      for (const file of files) {
        const problem = imageProblem(file, live.current.length + inFlight.current);
        if (problem) {
          setError(PROBLEM_TEXT[problem]);
          continue;
        }
        inFlight.current += 1;
        try {
          const { path } = await api.tasks.attach(sessionId, await toBase64(file));
          const item = {
            id: crypto.randomUUID(),
            path,
            preview: URL.createObjectURL(file),
            name: file.name || "imagem",
          };
          setItems((current) => [...current, item]);
        } catch (failure) {
          setError(
            failure instanceof Error ? failure.message : "Não foi possível anexar a imagem."
          );
        } finally {
          inFlight.current -= 1;
        }
      }
      if (inFlight.current === 0) setBusy(false);
    },
    [sessionId]
  );

  const remove = (id: string) =>
    setItems((current) => {
      const gone = current.find((item) => item.id === id);
      if (gone) URL.revokeObjectURL(gone.preview);
      return current.filter((item) => item.id !== id);
    });

  const clear = () => {
    for (const item of live.current) URL.revokeObjectURL(item.preview);
    setItems([]);
    setError(null);
  };

  return {
    items,
    busy,
    error,
    enabled: !!sessionId,
    add,
    remove,
    clear,
    withReferences: (text: string) =>
      withImageReferences(
        text,
        items.map((item) => item.path)
      ),
  };
}

export function ImageStrip({
  attachments,
}: {
  attachments: ReturnType<typeof useImageAttachments>;
}) {
  if (!attachments.items.length && !attachments.error && !attachments.busy) return null;
  return (
    <div className="rw-image-strip">
      {attachments.items.map((item) => (
        <span key={item.id} className="rw-image-thumb">
          <img src={item.preview} alt={item.name} />
          <button
            type="button"
            aria-label={`Remover ${item.name}`}
            onClick={() => attachments.remove(item.id)}
          >
            <Icon name="close" size={12} />
          </button>
        </span>
      ))}
      {attachments.busy && <span className="rw-image-status">Enviando imagem…</span>}
      {attachments.error && (
        <span className="rw-image-status is-error" role="alert">
          {attachments.error}
        </span>
      )}
    </div>
  );
}
