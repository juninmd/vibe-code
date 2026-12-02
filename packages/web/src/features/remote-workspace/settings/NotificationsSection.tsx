import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "../../../api/client";
import {
  currentPushSubscription,
  type PushSupport,
  pushSupport,
  subscribeToPush,
  unsubscribeFromPush,
} from "../../../pwa/push";
import { Button } from "../../../ui/Button";

type Phase = "idle" | "subscribing" | "subscribed" | "error";

/** Push notifications for the moments the agent is blocked on a person. */
export function NotificationsSection() {
  const config = useQuery({
    queryKey: ["push-config"],
    queryFn: () => api.push.config(),
    retry: 0,
  });
  const [support] = useState<PushSupport>(() => pushSupport());
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [subscribed, setSubscribed] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    void currentPushSubscription().then((subscription) => {
      if (!cancelled) setSubscribed(!!subscription);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const enable = useMutation({
    mutationFn: async () => {
      const config2 = config.data;
      if (!config2) throw new Error("Servidor sem configuração de push.");
      const subscription = await subscribeToPush(config2.publicKey);
      await api.push.subscribe(subscription);
    },
    onMutate: () => {
      setPhase("subscribing");
      setError(null);
    },
    onSuccess: () => {
      setPhase("subscribed");
      setSubscribed(true);
      setStatus("Notificações ativas neste dispositivo.");
      void config.refetch();
    },
    onError: (cause) => {
      setPhase("error");
      setError(cause instanceof Error ? cause.message : String(cause));
    },
  });

  const disable = useMutation({
    mutationFn: async () => {
      const endpoint = await unsubscribeFromPush();
      if (endpoint) await api.push.unsubscribe(endpoint);
    },
    onSuccess: () => {
      setSubscribed(false);
      setPhase("idle");
      setStatus("Notificações desativadas neste dispositivo.");
      void config.refetch();
    },
    onError: (cause) => setError(cause instanceof Error ? cause.message : String(cause)),
  });

  const test = useMutation({
    mutationFn: () => api.push.test(),
    onSuccess: (result) => {
      setStatus(
        result.sent > 0
          ? "Enviado. A notificação deve aparecer em instantes."
          : "Nenhum dispositivo inscrito recebeu o teste."
      );
      void config.refetch();
    },
    onError: (cause) => setError(cause instanceof Error ? cause.message : String(cause)),
  });

  const busy = enable.isPending || disable.isPending || test.isPending;
  const serverEnabled = config.data?.enabled ?? false;

  return (
    <section className="rw-settings-card">
      <div className="rw-card-heading">
        <h2>Avisos no dispositivo</h2>
        <p>
          Receba um aviso quando o agente faz uma pergunta, pede aprovação ou termina o turno —
          mesmo com o app fechado. Cada dispositivo tem a própria inscrição.
        </p>
      </div>

      {support === "unsupported" && (
        <p className="rw-section-note" role="status">
          Este navegador não expõe Push API. No iPhone, instale o app na tela inicial (iOS 16.4+) e
          ative por lá; a origem precisa ser HTTPS.
        </p>
      )}
      {support === "denied" && (
        <p className="rw-section-note" role="alert">
          As notificações estão bloqueadas para este site. Libere em Configurações do navegador →
          Notificações e recarregue.
        </p>
      )}
      {support === "supported" && config.isSuccess && !serverEnabled && (
        <p className="rw-section-note" role="status">
          O servidor está com push desligado (<code>VIBE_PUSH_ENABLED=false</code>).
        </p>
      )}

      {support === "supported" && serverEnabled && (
        <div className="rw-notify-actions">
          {subscribed ? (
            <>
              <Button loading={test.isPending} disabled={busy} onClick={() => test.mutate()}>
                Enviar teste
              </Button>
              <Button loading={disable.isPending} disabled={busy} onClick={() => disable.mutate()}>
                Desativar neste dispositivo
              </Button>
            </>
          ) : (
            <Button
              variant="primary"
              loading={enable.isPending || phase === "subscribing"}
              disabled={busy}
              onClick={() => enable.mutate()}
            >
              Ativar notificações
            </Button>
          )}
          <small className="rw-section-note">
            {config.data ? `${config.data.subscriptions} dispositivo(s) inscrito(s).` : ""}
          </small>
        </div>
      )}

      {status && (
        <p className="rw-section-note" role="status">
          {status}
        </p>
      )}
      {error && (
        <p className="rw-section-note" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
