import { useEffect, useState } from "react";
import { Icon } from "../features/remote-workspace/Icon";
import { applyServiceWorkerUpdate, onServiceWorkerUpdate } from "./register";
import "./pwa.css";

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

/**
 * Two small, dismissible bars: one offers to install the PWA once the browser
 * allows it, the other says a new build is ready and reloads on demand.
 */
export function PwaPrompts() {
  const [install, setInstall] = useState<InstallPromptEvent | null>(null);
  const [update, setUpdate] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const onInstall = (event: Event) => {
      event.preventDefault();
      setInstall(event as InstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", onInstall);
    const stop = onServiceWorkerUpdate(() => setUpdate(true));
    return () => {
      window.removeEventListener("beforeinstallprompt", onInstall);
      stop();
    };
  }, []);

  if (update) {
    return (
      <div className="rw-pwa-bar" role="status">
        <span>Nova versão disponível.</span>
        <button type="button" className="rw-pwa-primary" onClick={applyServiceWorkerUpdate}>
          Atualizar
        </button>
        <button
          type="button"
          className="rw-pwa-quiet"
          aria-label="Adiar atualização"
          onClick={() => setUpdate(false)}
        >
          Depois
        </button>
      </div>
    );
  }

  if (!install || dismissed) return null;

  return (
    <div className="rw-pwa-bar" role="status">
      <span>Instale o Vibe Code para abrir em tela cheia.</span>
      <button
        type="button"
        className="rw-pwa-primary"
        onClick={() => {
          void install
            .prompt()
            .then(() => install.userChoice)
            .finally(() => setInstall(null));
        }}
      >
        Instalar
      </button>
      <button
        type="button"
        className="rw-pwa-quiet"
        aria-label="Dispensar instalação"
        onClick={() => setDismissed(true)}
      >
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}
