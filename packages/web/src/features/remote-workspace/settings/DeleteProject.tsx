import { useId, useState } from "react";
import { Button } from "../../../ui/Button";

/** "Excluir" that states what is lost and only acts after a second, explicit click. */
export function DeleteProject({
  name,
  consequence,
  busy,
  disabled,
  onConfirm,
}: {
  name: string;
  consequence: string;
  busy: boolean;
  disabled: boolean;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const textId = useId();
  if (!asking)
    return (
      <Button
        variant="subtle"
        aria-label={`Excluir ${name}`}
        loading={busy}
        disabled={disabled}
        onClick={() => setAsking(true)}
      >
        Excluir
      </Button>
    );
  return (
    <div
      className="rw-delete-confirm"
      role="alertdialog"
      aria-label={`Confirmar exclusão de ${name}`}
      aria-describedby={textId}
      onKeyDown={(event) => {
        if (event.key === "Escape") setAsking(false);
      }}
    >
      <p id={textId}>
        <strong>Excluir {name}?</strong> {consequence}
      </p>
      {/* Focus lands on the safe choice. */}
      <Button autoFocus onClick={() => setAsking(false)}>
        Cancelar
      </Button>
      <Button
        variant="danger"
        disabled={disabled}
        onClick={() => {
          setAsking(false);
          onConfirm();
        }}
      >
        Excluir projeto
      </Button>
    </div>
  );
}
