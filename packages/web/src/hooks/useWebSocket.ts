import { useCurrentWorkspace } from "@vibe-code/core";
import type { WsClientMessage, WsServerMessage } from "@vibe-code/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { getApiKey } from "../api/client";
import { getNativeWsOrigin } from "../native/server-url";

type MessageHandler = (msg: WsServerMessage) => void;

export function useWebSocket(onMessage: MessageHandler) {
  const { workspaceId } = useCurrentWorkspace();
  const wsRef = useRef<WebSocket | null>(null);
  const [connected, setConnected] = useState(false);
  const onMessageRef = useRef(onMessage);
  onMessageRef.current = onMessage;

  /** Active task subscriptions that must be replayed after reconnect */
  const activeSubsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    let reconnectTimer: ReturnType<typeof setTimeout>;
    let attempts = 0;
    let destroyed = false;
    let pingTimer: ReturnType<typeof setInterval> | null = null;
    let missedPongs = 0;

    /** Replay all active subscriptions after reconnect */
    function replaySubscriptions(ws: WebSocket) {
      for (const taskId of activeSubsRef.current) {
        ws.send(JSON.stringify({ type: "subscribe", taskId }));
      }
    }

    function connect() {
      if (destroyed) return;
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const apiPort = import.meta.env.VITE_API_PORT || "3000";
      // The socket cannot set headers, so the access key travels as a query param.
      const params = new URLSearchParams();
      if (workspaceId) params.set("workspaceId", workspaceId);
      const apiKey = getApiKey();
      if (apiKey) params.set("api_key", apiKey);
      const queryParam = params.toString() ? `?${params.toString()}` : "";
      const nativeOrigin = getNativeWsOrigin();
      const wsUrl = nativeOrigin
        ? `${nativeOrigin}/ws${queryParam}`
        : import.meta.env.DEV
          ? `${protocol}//${window.location.hostname}:${apiPort}/ws${queryParam}`
          : `${protocol}//${window.location.host}/ws${queryParam}`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        setConnected(true);
        attempts = 0;
        missedPongs = 0;
        replaySubscriptions(ws);
        pingTimer = setInterval(() => {
          if (ws.readyState !== WebSocket.OPEN) return;
          missedPongs++;
          if (missedPongs > 2) {
            ws.close();
            return;
          }
          try {
            ws.send(JSON.stringify({ type: "ping" }));
          } catch {
            /* ignore */
          }
        }, 25000);
      };

      ws.onmessage = (evt) => {
        try {
          const msg: WsServerMessage = JSON.parse(evt.data);
          missedPongs = 0;
          onMessageRef.current(msg);
        } catch {
          // Malformed frame — ignore
        }
      };

      ws.onclose = (_evt) => {
        // A stale socket (e.g. React StrictMode's discarded first connection, or one still
        // closing after retryNow opened a replacement) must not clobber the live one, or
        // clear its keepalive and spawn a duplicate connection.
        if (wsRef.current && wsRef.current !== ws) return;
        if (wsRef.current === ws) {
          setConnected(false);
          wsRef.current = null;
        }
        if (pingTimer) {
          clearInterval(pingTimer);
          pingTimer = null;
        }
        if (destroyed) return;
        const delay = Math.min(1000 * 2 ** attempts, 30000);
        attempts++;
        reconnectTimer = setTimeout(connect, delay);
      };

      ws.onerror = () => {
        ws.close();
      };
    }

    connect();

    // Backoff timers are throttled while the tab sleeps and the network can return at any time:
    // retry at once when the tab wakes or the browser goes back online.
    function retryNow() {
      if (destroyed) return;
      if (document.visibilityState === "hidden") return;
      const state = wsRef.current?.readyState;
      if (state === WebSocket.OPEN || state === WebSocket.CONNECTING) return;
      clearTimeout(reconnectTimer);
      attempts = 0;
      connect();
    }
    window.addEventListener("online", retryNow);
    document.addEventListener("visibilitychange", retryNow);

    return () => {
      window.removeEventListener("online", retryNow);
      document.removeEventListener("visibilitychange", retryNow);
      destroyed = true;
      clearTimeout(reconnectTimer);
      if (pingTimer) clearInterval(pingTimer);
      wsRef.current?.close();
    };
  }, [workspaceId]);

  const sendIfConnected = useCallback((msg: WsClientMessage) => {
    const ws = wsRef.current;
    if (ws?.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify(msg));
  }, []);

  const send = useCallback(
    (msg: WsClientMessage) => {
      // Reconnect restores subscriptions from the active set.
      if (msg.type === "subscribe") {
        if (!activeSubsRef.current.has(msg.taskId)) {
          activeSubsRef.current.add(msg.taskId);
          sendIfConnected(msg);
        }
        return;
      }
      if (msg.type === "unsubscribe") {
        if (activeSubsRef.current.delete(msg.taskId)) sendIfConnected(msg);
        return;
      }
      // Terminal actions belong to the active connection. The view reattaches on reconnect.
      sendIfConnected(msg);
    },
    [sendIfConnected]
  );

  const subscribe = useCallback((taskId: string) => send({ type: "subscribe", taskId }), [send]);

  const unsubscribe = useCallback(
    (taskId: string) => send({ type: "unsubscribe", taskId }),
    [send]
  );

  return { connected, send, subscribe, unsubscribe };
}
