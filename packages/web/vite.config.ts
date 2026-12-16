import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { loadEnv } from "vite";
import { defineConfig } from "vitest/config";

function isExpectedNetworkError(err: unknown): boolean {
  const code = (err as { code?: string } | undefined)?.code;
  return code === "EPIPE" || code === "ECONNRESET" || code === "ERR_STREAM_DESTROYED";
}

function attachProxyErrorHandlers(proxy: any, label: string): void {
  proxy.on("error", (err: unknown) => {
    if (!isExpectedNetworkError(err)) {
      console.error(`[vite-proxy:${label}]`, err);
    }
  });

  proxy.on("proxyRes", (proxyRes: any, req: any, res: any) => {
    const teardown = () => {
      try {
        proxyRes.destroy();
      } catch {}
    };

    req.on("aborted", teardown);
    req.on("close", teardown);
    res.on("close", teardown);

    proxyRes.on("error", (err: unknown) => {
      if (!isExpectedNetworkError(err)) {
        console.error(`[vite-proxy:${label}:proxyRes]`, err);
      }
    });
  });
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const serverUrl = env.VITE_SERVER_URL || "http://localhost:3000";
  return {
    plugins: [
      {
        name: "suppress-client-socket-noise",
        configureServer(server) {
          // Ignore transient client socket disconnect errors in dev
          // so Vite does not spam stack traces while the app keeps running.
          server.httpServer?.on("clientError", (err, socket) => {
            const code = (err as { code?: string }).code;
            if (code === "EPIPE" || code === "ECONNRESET") {
              socket.destroy();
            }
          });
        },
      },
      react(),
      tailwindcss(),
    ],
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes("node_modules")) return;
            // Heavy libraries that only one lazy surface needs: keeping them out
            // of the shared vendor chunk removes them from the first load.
            if (id.includes("node_modules/three")) return "vendor-three";
            if (id.includes("node_modules/@xterm")) return "vendor-xterm";
            if (
              /node_modules\/(react-markdown|remark-|micromark|mdast|hast|unified|unist|vfile|property-information|space-separated-tokens|comma-separated-tokens|html-url-attributes|devlop|bail|trough|is-plain-obj|zwitch|longest-streak|ccount|markdown-table|character-entities|decode-named-character-reference|trim-lines|estree-util)/.test(
                id
              )
            )
              return "vendor-markdown";
            if (id.includes("react") || id.includes("react-dom")) {
              return "vendor-react";
            }
            return "vendor";
          },
        },
      },
    },
    test: {
      pool: "forks",
      environment: "jsdom",
      setupFiles: ["./src/test/setup.ts"],
      // Process the workspace sheets so their readability guard test can read them via `?raw`.
      css: { include: [/(workspace(-mobile|-console)?|surfaces)\.css/] },
      globals: true,
      exclude: ["node_modules/**", "dist/**"],
      coverage: {
        provider: "v8",
        reporter: ["text", "lcov"],
        include: ["src/**/*.{ts,tsx}"],
        exclude: ["src/test/**", "src/main.tsx"],
      },
    },
    server: {
      port: 5173,
      hmr: {
        host: "localhost",
        clientPort: 5173,
      },
      proxy: {
        "/api": {
          target: serverUrl,
          changeOrigin: true,
          timeout: 60000,
          proxyTimeout: 60000,
          configure: (proxy) => attachProxyErrorHandlers(proxy, "api"),
        },
        "/ws": {
          target: serverUrl.replace(/^http/, "ws"),
          ws: true,
          changeOrigin: true,
          configure: (proxy) => attachProxyErrorHandlers(proxy, "ws"),
        },
      },
    },
  };
});
