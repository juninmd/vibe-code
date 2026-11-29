import { useState } from "react";
import { normalizeServerUrl, setServerUrl } from "./server-url";

/** First-run screen of the Android app: pick the Harness server to control. */
export default function ServerSetup() {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function connect(e: React.FormEvent) {
    e.preventDefault();
    const url = normalizeServerUrl(value);
    if (!url) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(String(res.status));
      setServerUrl(url);
      window.location.reload();
    } catch {
      setError("Não foi possível conectar. Verifique o endereço e a rede.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-[#1c1c1b] p-6 text-[#e9e6df]">
      <form onSubmit={connect} className="w-full max-w-sm space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight">Harness Remote</h1>
        <p className="text-sm text-[#b7b3aa]">
          Informe o endereço do servidor (ex.: 192.168.0.10:3000).
        </p>
        <input
          // Not type="url": that rejects the scheme-less "192.168.0.10:3000" this screen suggests.
          type="text"
          inputMode="url"
          aria-label="Endereço do servidor"
          autoCapitalize="none"
          autoCorrect="off"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="https://meu-servidor.com"
          className="w-full rounded-lg border border-[#42423d] bg-[#232322] px-3 py-2 text-base"
        />
        {error && <p className="text-sm text-[#e1a19a]">{error}</p>}
        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-lg bg-[#7fdcc0] px-3 py-2 font-medium text-[#0f1a16] transition-colors hover:bg-[#9ae6cf] disabled:opacity-50"
        >
          {busy ? "Conectando…" : "Conectar"}
        </button>
      </form>
    </main>
  );
}
