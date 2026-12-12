"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { API_URL, authHeaders } from "./api";

/* eslint-disable @typescript-eslint/no-explicit-any */
export type LiveIntakeEventItem = {
  id: string;
  source_id: string | null;
  record_id: string | null;
  event_type: string;
  channel: string;
  title: string;
  summary: string;
  payload: Record<string, any>;
  created_at: string;
};

/**
 * Subscribe to the real-time SSE intake stream (`/v1/intake/stream`) using fetch()
 * with standard session headers. Automatically invalidates dashboard queries when
 * live Gmail emails or webhook payloads arrive and highlights newly updated rows.
 */
export function useLiveIntakeStream(enabled: boolean) {
  const qc = useQueryClient();
  const [connected, setConnected] = useState(false);
  const [lastEvent, setLastEvent] = useState<LiveIntakeEventItem | null>(null);
  const [flashedIds, setFlashedIds] = useState<Record<string, number>>({});
  const timersRef = useRef<number[]>([]);

  useEffect(() => {
    if (!enabled) {
      setConnected(false);
      return;
    }

    let cancelled = false;
    let controller: AbortController | null = null;
    let retryMs = 1500;

    const markFlashed = (recordId: string | null) => {
      if (!recordId) return;
      setFlashedIds((prev) => ({ ...prev, [recordId]: Date.now() }));
      const t = window.setTimeout(() => {
        setFlashedIds((prev) => {
          const next = { ...prev };
          delete next[recordId];
          return next;
        });
      }, 9000);
      timersRef.current.push(t);
    };

    const connect = async () => {
      if (cancelled) return;
      controller = new AbortController();
      try {
        const res = await fetch(`${API_URL}/v1/intake/stream`, {
          headers: authHeaders({ Accept: "text/event-stream" }),
          signal: controller.signal,
        });
        if (!res.ok || !res.body) {
          throw new Error(`SSE HTTP ${res.status}`);
        }
        setConnected(true);
        retryMs = 1500;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (!cancelled) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split("\n\n");
          buffer = frames.pop() ?? "";

          for (const frame of frames) {
            if (!frame.trim() || frame.startsWith(":")) continue;
            let eventName = "message";
            const dataLines: string[] = [];
            for (const line of frame.split("\n")) {
              if (line.startsWith("event:")) eventName = line.slice(6).trim();
              else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
            }
            if (eventName === "intake_event" && dataLines.length > 0) {
              try {
                const ev = JSON.parse(dataLines.join("\n")) as LiveIntakeEventItem;
                setLastEvent(ev);
                markFlashed(ev.record_id);
                qc.invalidateQueries({ queryKey: ["intake-live-feed"] });
                qc.invalidateQueries({ queryKey: ["intake-overview"] });
                qc.invalidateQueries({ queryKey: ["invoices-status-overview"] });
                qc.invalidateQueries({ queryKey: ["invoices-status"] });
                qc.invalidateQueries({ queryKey: ["quality-segregation"] });
              } catch {
                /* malformed frame */
              }
            }
          }
        }
      } catch {
        setConnected(false);
      }

      if (!cancelled) {
        setConnected(false);
        const wait = retryMs;
        retryMs = Math.min(10000, retryMs * 1.5);
        const t = window.setTimeout(connect, wait);
        timersRef.current.push(t);
      }
    };

    connect();

    return () => {
      cancelled = true;
      controller?.abort();
      for (const t of timersRef.current) window.clearTimeout(t);
      timersRef.current = [];
    };
  }, [enabled, qc]);

  return { connected, lastEvent, flashedIds };
}
