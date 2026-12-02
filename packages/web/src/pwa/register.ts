/**
 * Service worker registration plus update signalling.
 *
 * Only runs for the production bundle: in dev the Vite server serves the shell
 * and a SW would fight HMR. Safe to call unconditionally.
 */

type UpdateListener = () => void;

const updateListeners = new Set<UpdateListener>();
let current: ServiceWorkerRegistration | null = null;

/** Calls the listener when a new build is installed and waiting to take over. */
export function onServiceWorkerUpdate(listener: UpdateListener): () => void {
  updateListeners.add(listener);
  return () => updateListeners.delete(listener);
}

/** Replaces the running page with the new build. */
export function applyServiceWorkerUpdate(): void {
  current?.waiting?.postMessage({ type: "SKIP_WAITING" });
  window.location.reload();
}

function announceUpdate(): void {
  for (const listener of updateListeners) {
    try {
      listener();
    } catch {
      // A broken listener must not stop the others.
    }
  }
}

export function registerServiceWorker(): void {
  if (typeof window === "undefined") return;
  if (!("serviceWorker" in navigator)) return;
  if (!import.meta.env.PROD) return;

  const register = () => {
    navigator.serviceWorker
      .register("/sw.js", { scope: "/" })
      .then((registration) => {
        current = registration;
        // A worker that is already waiting means a build was installed earlier.
        if (registration.waiting && navigator.serviceWorker.controller) announceUpdate();
        registration.addEventListener("updatefound", () => {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener("statechange", () => {
            if (installing.state === "installed" && navigator.serviceWorker.controller) {
              announceUpdate();
            }
          });
        });
      })
      .catch((err) => {
        console.warn("[pwa] Service worker registration failed:", err);
      });
  };

  if (document.readyState === "complete") register();
  else window.addEventListener("load", register, { once: true });
}
