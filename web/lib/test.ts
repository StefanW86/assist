import { getJson } from "./api";

export type TestRound = { user: string; assistant: string; firstAudioMs: number | null; tools: { name: string; ms: number }[] };
export type TestConversation = {
  id: number;
  source: "device" | "browser";
  deviceName: string | null;
  startedAt: string;
  endedAt: string;
  billedSeconds: number | null;
  wallSeconds: number;
  setupMs: number | null;
  endReason: string;
  overLimit: boolean;
  usd: number;
  rounds: TestRound[];
};
export type Timing = { mean: number | null; p95: number | null };
export type Usage = { seconds: number; usd: number };
export type TestData = {
  conversations: TestConversation[];
  stats: { setupMs: Timing; firstAudioMs: Timing; today: Usage; days30: Usage };
  devices: { id: number; name: string; connectedSince: string | null; lastWakeAt: string | null; sessionOpen: boolean }[];
};

export const loadTest = () => getJson<TestData>("/api/test");

const END_REASONS: Record<string, string> = {
  follow_up_expired: "Fenster abgelaufen",
  stop: "Gestoppt",
  limit: "Obergrenze",
  watchdog: "Wächter",
  error: "Fehler",
  disconnect: "Gerät getrennt",
  shutdown: "Server beendet",
  user: "Beendet",
  idle: "Leerlauf",
  hidden: "Seite verlassen",
};
export const endReasonText = (reason: string) => END_REASONS[reason] ?? reason;

export const clock = (iso: string) => new Date(iso).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
export const dateTime = (iso: string) => `${new Date(iso).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit" })} ${clock(iso)}`;
export const minutes = (seconds: number) => `${(seconds / 60).toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} min`;
export const dollars = (usd: number) => usd.toLocaleString("de-DE", { style: "currency", currency: "USD" });
export const ms = (value: number) => `${Math.round(value)} ms`;
