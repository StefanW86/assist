// WebRTC-Ablauf laut https://developers.openai.com/api/docs/guides/voice-webrtc?api=live (geprueft 2026-10-29):
// Datenkanal "oai-events" vor createOffer, kein session.start senden, auf session.started warten,
// Ende mit session.close und erst nach session.closed die Verbindung schliessen.
import type { Round } from "../../server/measure/store.ts";
import { postJson } from "./api.ts";
import {
  type ApprovalResult,
  createDelegationHandler,
  createTranscript,
  DELEGATION_CREATED,
  INPUT_TRANSCRIPT_DELTA,
  OUTPUT_TRANSCRIPT_DELTA,
  SESSION_CLOSED,
  toolPath,
} from "../../server/delegation.ts";

const DATA_CHANNEL = "oai-events";
const SESSION_STARTED = "session.started";
const SESSION_CLOSE = "session.close";
const ERROR = "error";

export type EndReason = "user" | "idle" | "limit" | "hidden" | "error";
const MAX_TEXT = 2000; // Grenzen der Meldung an POST /api/conversations
const MAX_ROUNDS = 50;

export type LiveEvents = {
  onState(s: "connecting" | "connected" | "closed"): void;
  onUserText(text: string, final: boolean): void;
  onAssistantText(text: string, final: boolean): void;
  onWorking(active: boolean): void;
  onError(msg: string): void;
  onUnreachable(names: string[]): void;
};

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function connectLive(ev: LiveEvents): Promise<{ close(reason: EndReason): void; limits: { idleS: number; maxS: number }; micStream: MediaStream; remoteStream: MediaStream }> {
  ev.onState("connecting");
  const clickedAt = Date.now();
  let startedAt = 0;
  let setupMs = 0;
  let billedSeconds: number | null = null;
  let endReason: EndReason = "error"; // ohne close(): Verbindungsabbruch bzw. Ende durch den Server
  let reported = false;
  const rounds: Round[] = [];
  const round = () => {
    if (!rounds.length) rounds.push({ user: "", assistant: "", firstAudioMs: null, tools: [] });
    return rounds[rounds.length - 1]!;
  };
  // jedes begonnene Gespräch wird gemeldet; bei "hidden" muss die Anfrage die Seite überleben
  const report = (keepalive: boolean) => {
    if (reported || !startedAt) return;
    reported = true;
    const body = {
      startedAt: new Date(startedAt).toISOString(),
      endedAt: new Date().toISOString(),
      setupMs,
      billedSeconds,
      endReason,
      rounds: rounds.slice(-MAX_ROUNDS).map((r) => ({ ...r, user: r.user.slice(0, MAX_TEXT), assistant: r.assistant.slice(0, MAX_TEXT), tools: r.tools.slice(0, MAX_ROUNDS) })),
    };
    void fetch("/api/conversations", { method: "POST", credentials: "same-origin", keepalive, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => {});
  };
  let micStream: MediaStream | undefined;
  const remoteStream = new MediaStream();
  const pc = new RTCPeerConnection();
  const audio = document.createElement("audio");
  audio.autoplay = true;
  audio.srcObject = remoteStream;
  document.body.append(audio);

  let closed = false;
  const teardown = () => {
    if (closed) return;
    closed = true;
    report(false);
    pc.close();
    micStream?.getTracks().forEach((t) => t.stop());
    audio.remove();
    ev.onWorking(false);
    ev.onState("closed");
  };

  try {
    // Echo-Unterdrueckung: das eigene "Ja oder Nein?" des Assistenten darf nicht als Nutzereingabe zurueckkommen
    const mic = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    micStream = mic;
    for (const track of mic.getTracks()) pc.addTrack(track, mic);
    pc.ontrack = (e) => remoteStream.addTrack(e.track);
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed") ev.onError("Verbindung getrennt");
      if (pc.connectionState === "failed" || pc.connectionState === "closed") teardown();
    };
    const dc = pc.createDataChannel(DATA_CHANNEL);
    const send = (msg: object) => {
      if (dc.readyState !== "open") return false;
      dc.send(JSON.stringify(msg));
      return true;
    };

    // Nur finale Nutzeraeusserungen gehen an den Server (Grundlage der Bestaetigungspruefung).
    let posting: Promise<unknown> = Promise.resolve();
    const user = createTranscript(INPUT_TRANSCRIPT_DELTA, [OUTPUT_TRANSCRIPT_DELTA, DELEGATION_CREATED, SESSION_CLOSED], (text, final) => {
      ev.onUserText(text, final);
      if (final) {
        rounds.push({ user: text, assistant: "", firstAudioMs: null, tools: [] });
        posting = posting.then(() => postJson("/api/transcript", { text })).catch((e) => ev.onError(errMsg(e)));
      }
    });
    const assistant = createTranscript(OUTPUT_TRANSCRIPT_DELTA, [INPUT_TRANSCRIPT_DELTA, SESSION_CLOSED], (text, final) => {
      ev.onAssistantText(text, final);
      if (final) round().assistant = text;
    });
    // ein "Ja" muss beim Server sein, bevor confirm_action bzw. eine Freigabe geprueft wird
    const afterTranscript = async <T>(path: string, body: unknown) => {
      user.end();
      await posting;
      return postJson<T>(path, body);
    };
    const delegation = createDelegationHandler(
      send,
      async (name, args) => {
        const t0 = Date.now();
        try {
          return await afterTranscript(toolPath(name)!, args);
        } finally {
          round().tools.push({ name, ms: Date.now() - t0 });
        }
      },
      ev.onWorking,
      (req) => afterTranscript<ApprovalResult>("/api/mcp/approval", req),
    );

    dc.onmessage = (m) => {
      let event: any;
      try {
        event = JSON.parse(m.data);
      } catch {
        return;
      }
      if (!event || typeof event !== "object") return;
      user.handle(event);
      assistant.handle(event);
      delegation(event).catch((e) => ev.onError(errMsg(e)));
      if (event.type === SESSION_STARTED) {
        startedAt = Date.now();
        setupMs = startedAt - clickedAt;
        ev.onState("connected");
      }
      if (event.type === ERROR) ev.onError(event.error?.message ?? "Unbekannter Fehler");
      if (event.type === SESSION_CLOSED) {
        const seconds = event.usage?.seconds;
        billedSeconds = typeof seconds === "number" ? Math.round(seconds) : null;
        teardown(); // auch bei Ablauf/Abbruch durch den Server
      }
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await new Promise<void>((resolve) => {
      if (pc.iceGatheringState === "complete") return resolve();
      const timer = setTimeout(resolve, 10_000);
      pc.addEventListener("icegatheringstatechange", () => {
        if (pc.iceGatheringState === "complete") (clearTimeout(timer), resolve());
      });
    });
    const answer = await postJson<{ sdp: string; id: string; unreachable: string[]; limits: { idleS: number; maxS: number } }>("/api/session", { sdp: pc.localDescription!.sdp });
    ev.onUnreachable(answer.unreachable);
    await pc.setRemoteDescription({ type: "answer", sdp: answer.sdp });

    return {
      micStream: mic,
      remoteStream,
      limits: answer.limits,
      close(reason) {
        if (closed) return;
        endReason = reason;
        if (reason === "hidden") {
          // nicht auf session.closed warten; laufende Äußerungen vorher abschließen (Assistent zuerst: seine Runde ist die letzte)
          assistant.end();
          user.end();
          report(true);
        }
        if (dc.readyState !== "open") return teardown();
        setTimeout(teardown, 2000); // max. 2 s auf session.closed warten; teardown ist idempotent
        send({ type: SESSION_CLOSE });
      },
    };
  } catch (e) {
    ev.onError(e instanceof DOMException && e.name === "NotAllowedError" ? "Kein Mikrofonzugriff – bitte im Browser erlauben" : "Verbindung fehlgeschlagen");
    teardown();
    throw e;
  }
}
