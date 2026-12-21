import type { Config } from "../config.ts";
import { addUsage, createDelegationHandler, createTranscript, DELEGATION_CREATED, INPUT_TRANSCRIPT_DELTA, OUTPUT_TRANSCRIPT_DELTA, SESSION_CLOSED } from "../delegation.ts";
import { sessionFromSettings } from "../live.ts";
import type { WarmSocket } from "../live-warm.ts";
import { type LiveEnd, type LiveSession, openLiveSession } from "../live-ws.ts";
import { FAREWELL_PROMPT, greetingPrompt, speakerHint } from "../prompt.ts";
import { isRadioStop } from "../radio/intent.ts";
import type { SettingsStore } from "../settings/store.ts";
import { createStopDetector } from "../stopWords.ts";
import type { Tools } from "../tools.ts";
import type { Round } from "../measure/store.ts";
import { amplifyVoice, createUpsampler, rms } from "./audio.ts";
import { error, interrupt, phase } from "./protocol.ts";
import type { DeviceLink } from "./server.ts";
import { createWatchdog } from "./watchdog.ts";

const LOUD_RMS = 500;
const ANSWER_END_SILENCE_MS = 600;
const PRE_START_BUFFER_MS = 10_000;
const IDLE_GRACE_MS = 1500;
/** Frist für `session.started` auf dem Bereitschafts-Socket, danach eine frische Verbindung. */
const WARM_START_TIMEOUT_MS = 2000;
const WATCHDOG_GRACE_MS = 10_000;
/** dBFS bezogen auf 32768, eine Nachkommastelle. */
const dbfs = (amplitude: number) => Math.round(20 * Math.log10(amplitude / 32768) * 10) / 10;
const SESSION_STARTED = "session.started";
const OUTPUT_AUDIO_DELTA = "session.output_audio.delta";

export type EndReason = "follow_up_expired" | "stop" | "disconnect" | "error" | "limit" | "watchdog" | "shutdown";
export type ConversationRecord = {
  deviceName: string;
  startedAt: string;
  endedAt: string;
  billedSeconds: number | null;
  wallSeconds: number;
  setupMs: number | null;
  /** ms ab dem Wecken: Socket offen, erster Mikrofon-Ton gesendet, erster lauter Ton von OpenAI; null = nicht eingetreten. */
  openMs: number | null;
  firstInputMs: number | null;
  firstOutputMs: number | null;
  /** dBFS aller lauten Ausgabe-Pakete vor der Verstärkung. */
  outRmsDb: number | null;
  outPeakDb: number | null;
  endReason: EndReason;
  overLimit: boolean;
  /** Die Sitzung lief auf dem Bereitschafts-Socket. */
  warm: boolean;
  rounds: Round[];
};

type LiveEvent = { type?: string; delta?: string };
type Conversation = { readonly deviceId: number; readonly ending: boolean; /** false: die Sitzung endet gerade, das Aktivierungswort braucht eine neue. */ wake(): boolean; input(pcm16k: Buffer): void; bargeIn(): void; /** Nachfrage-Fenster des Geräts abgelaufen. */ flush(): void; end(reason: EndReason): Promise<void> };

/** One conversation per device = one GPT Live session, opened only on `wake`. */
export function createConversations({
  settings,
  config,
  tools,
  openLive = openLiveSession,
  now = Date.now,
  farewellLimits = { startMs: 3000, maxMs: 8000 },
  warmSocket,
  onEnd,
}: {
  settings: SettingsStore;
  config: Config;
  tools: Pick<Tools, "callTool" | "approve" | "addUtterance" | "loadSession">;
  openLive?: typeof openLiveSession;
  now?: () => number;
  /** Verabschiedung: Frist bis zum Beginn der Ausgabe und Höchstdauer der Ausgabe. */
  farewellLimits?: { startMs: number; maxMs: number };
  warmSocket?: WarmSocket;
  onEnd: (record: ConversationRecord) => void;
}) {
  const open = new Set<Conversation>();
  // wake wartet nie auf MCP-Server: die Sitzung nimmt den zuletzt geladenen Stand, anfangs keinen
  let loaded: Awaited<ReturnType<Tools["loadSession"]>> | undefined;
  let loadRun = 0;
  const reload = () => {
    const run = ++loadRun;
    void tools.loadSession().then(
      (r) => void (run === loadRun && (loaded = r)),
      (e) => console.warn("MCP-Server laden fehlgeschlagen:", e instanceof Error ? e.message : e),
    );
  };
  const buildSession = (greeting: boolean, deviceName: string) => ({
    ...sessionFromSettings(settings, loaded ?? { servers: [], tools: [] }, { voiceHint: speakerHint(deviceName), now: now() }),
    audio: { format: { type: "audio/pcm", rate: 24000 } },
    ...(greeting ? { input: [{ type: "message", role: "developer", content: [{ type: "input_text", text: greetingPrompt(now()) }] }] } : {}),
  });
  const watchdog = createWatchdog({ now, limitMs: () => settings.getLive().sessionMaxS * 1000 + WATCHDOG_GRACE_MS });

  function start(link: DeviceLink, turnId: () => number, done: (c: Conversation) => void): Conversation {
    const wakeAt = now();
    // Der Name kann seit dem Verbinden geändert worden sein.
    const currentName = () => settings.listDevices().find((d) => d.id === link.device.id)?.name ?? link.device.name;
    const upsample = createUpsampler();
    const gainPct = settings.getLive().deviceGainPct;
    let pending: { at: number; pcm: Buffer }[] = [];
    let startedAt: number | null = null;
    let reason: EndReason | null = null;
    let overLimit = false;
    let closing: Promise<void> | undefined;
    let speaking = false;
    let discarding = false;
    let delegating = false;
    let followUp = false;
    // Bis zur ersten Ausgabe bzw. Äußerung: die Begrüßung ist keine Antwort und wird nicht gemessen.
    let greeting = settings.getLive().deviceGreeting;
    // Grund, mit dem die Sitzung nach der laufenden Verabschiedung endet.
    let farewell: EndReason | null = null;
    let farewellTimer: NodeJS.Timeout | undefined;
    let userSpoke = false;
    let lastUtterance = "";
    let silentSince: number | null = null;
    let lastLoudInputAt: number | null = null;
    let openMs: number | null = null;
    let firstInputMs: number | null = null;
    let firstOutputMs: number | null = null;
    const loudOut = { sumSquares: 0, samples: 0, peak: 0 };
    // Runde, deren Antwort nach dem Ende der Delegation noch aussteht.
    let awaitingAnswer: Round | null = null;
    const sinceWake = () => now() - wakeAt;
    let idleTimer: NodeJS.Timeout | undefined;
    let limitTimer: NodeJS.Timeout | undefined;
    const rounds: Round[] = [];
    // Kam der Ton vor dem finalen Nutzer-Transkript, wartet die Latenz hier auf ihre Runde.
    let pendingFirstAudioMs: number | null = null;
    let roundAt = -1;
    const addRound = (user: string) => {
      rounds.push({ user, assistant: "", firstAudioMs: pendingFirstAudioMs, tools: [] });
      pendingFirstAudioMs = null;
      awaitingAnswer = null;
      roundAt = now();
      return rounds[rounds.length - 1];
    };
    // Assistenten-Text ohne Nutzer-Äußerung (Begrüßung): eigene Runde, die keine Latenz bekommt.
    const round = () => rounds.at(-1) ?? (rounds.push({ user: "", assistant: "", firstAudioMs: null, tools: [] }), rounds[0]);

    const setPhase = (name: string, extra?: Record<string, unknown>) => link.send(phase(name, turnId(), extra));
    const pauseIdle = () => clearTimeout(idleTimer);
    const restartIdle = () => {
      pauseIdle();
      if (speaking || delegating || reason || farewell) return;
      idleTimer = setTimeout(() => sayGoodbye("follow_up_expired"), settings.getLive().followUpS * 1000 + IDLE_GRACE_MS);
    };
    const prunePending = () => {
      const oldest = now() - PRE_START_BUFFER_MS;
      while (pending.length && pending[0].at < oldest) pending.shift();
    };

    function end(r: EndReason) {
      if (closing) return closing;
      reason = r;
      stopWord.cancel();
      clearTimeout(idleTimer);
      clearTimeout(limitTimer);
      clearTimeout(farewellTimer);
      setPhase("idle");
      return (closing = live.close());
    }

    /** Bricht eine laufende Ausgabe am Gerät ab und beendet die Sitzung. */
    const stopNow = (r: EndReason) => {
      if (speaking) link.send(interrupt("stopped", turnId()));
      void end(r);
    };
    const endFarewell = () => stopNow(farewell!);

    /** Lässt GPT Live einen Abschiedssatz sprechen; die Sitzung endet nach dessen Ausgabe mit `r`. */
    function sayGoodbye(r: EndReason) {
      if (reason || farewell) return;
      // Texte bis hierher gehören zu ihren Runden, der Abschied hängt sich an die letzte.
      assistant.end();
      user.end();
      // Ohne Nutzer-Äußerung (Fehlauslösung) spräche das Gerät ins Leere.
      const ordered =
        settings.getLive().deviceFarewell && userSpoke && !delegating && startedAt !== null && live.send({ type: "session.thinking.append", delegation_id: null, content: FAREWELL_PROMPT });
      if (!ordered) return stopNow(r);
      farewell = r;
      stopWord.cancel();
      pauseIdle();
      farewellTimer = setTimeout(endFarewell, speaking ? farewellLimits.maxMs : farewellLimits.startMs);
    }

    function bargeIn() {
      if (reason) return;
      link.send(interrupt("barge_in", turnId()));
      speaking = false;
      followUp = false;
      discarding = true;
      greeting = false;
      silentSince = null;
      restartIdle();
    }

    function answerEnd() {
      greeting = false;
      if (delegating) return setPhase("thinking");
      followUp = true;
      setPhase("listening", { follow_up: true });
      restartIdle();
    }

    // RMS steers only the device phases; GPT Live streams silence continuously and has no "answer done" event.
    function output(pcm: Buffer) {
      const t = now();
      const loud = rms(pcm) >= LOUD_RMS;
      if (loud) {
        silentSince = null;
        firstOutputMs ??= sinceWake();
        for (let i = 0; i < pcm.length - 1; i += 2) {
          const sample = pcm.readInt16LE(i);
          loudOut.sumSquares += sample ** 2;
          loudOut.peak = Math.max(loudOut.peak, Math.abs(sample));
        }
        loudOut.samples += pcm.length >> 1;
        if (awaitingAnswer && lastLoudInputAt !== null) {
          awaitingAnswer.answerMs = Math.max(0, t - lastLoudInputAt);
          awaitingAnswer = null;
        }
      }
      if (!loud) silentSince ??= t;
      const answerOver = silentSince !== null && t - silentSince >= ANSWER_END_SILENCE_MS;
      if (discarding) {
        discarding = !answerOver;
        return;
      }
      if (loud && !speaking) {
        speaking = true;
        followUp = false;
        if (farewell) {
          clearTimeout(farewellTimer);
          farewellTimer = setTimeout(endFarewell, farewellLimits.maxMs);
        } else if (lastLoudInputAt !== null && !greeting) {
          const ms = Math.max(0, t - lastLoudInputAt);
          // Die Runde dieser Äußerung gehört nur dazu, wenn sie nach dem letzten lauten Mikrofon-Paket entstand.
          if (roundAt >= lastLoudInputAt) rounds[rounds.length - 1].firstAudioMs ??= ms;
          else pendingFirstAudioMs = ms;
        }
        pauseIdle();
        setPhase("speaking");
      }
      if (!speaking) return;
      link.sendAudio(amplifyVoice(pcm, gainPct));
      if (answerOver) {
        speaking = false;
        if (farewell) void end(farewell);
        else answerEnd();
      }
    }

    const stopWord = createStopDetector((kind) => {
      if (kind === "polite") sayGoodbye("stop");
      else stopNow("stop");
    });
    const user = createTranscript(INPUT_TRANSCRIPT_DELTA, [OUTPUT_TRANSCRIPT_DELTA, DELEGATION_CREATED, SESSION_CLOSED], (text, final) => {
      if (farewell) return;
      if (!final) return stopWord.text(text);
      stopWord.end(text);
      tools.addUtterance(text);
      const r = addRound(text);
      // Live zerlegt einen Satz bei laufender Musik oft in zwei Äußerungen.
      const heard = `${lastUtterance} ${text}`;
      lastUtterance = text;
      if (isRadioStop(heard)) {
        lastUtterance = "";
        const at = now();
        void tools.callTool("radio_stop", {}, { deviceId: link.device.id }).then(() => r.tools.push({ name: "radio_stop", ms: now() - at, at: at - wakeAt }));
      }
    });
    const assistant = createTranscript(OUTPUT_TRANSCRIPT_DELTA, [INPUT_TRANSCRIPT_DELTA, SESSION_CLOSED], (text, final) => {
      if (!final) return;
      const r = round();
      r.assistant = r.assistant ? `${r.assistant} ${text}` : text;
    });
    // Ein "ja" muss im Bestätigungsspeicher sein, bevor confirm_action bzw. eine Freigabe geprüft wird.
    const delegation = createDelegationHandler(
      (msg) => !reason && live.send(msg),
      async (name, args) => {
        user.end();
        return tools.callTool(name, args as Record<string, unknown>, { deviceId: link.device.id });
      },
      // Der Handler kennt offene Aufrufe und ausstehende response.create; ein response.completed allein beendet nichts.
      (active) => {
        delegating = active;
        if (active) {
          awaitingAnswer = null;
          pauseIdle();
        } else {
          const last = rounds.at(-1);
          awaitingAnswer = last && last.answerMs === undefined ? last : null;
          restartIdle();
        }
      },
      async (req) => {
        user.end();
        return tools.approve(req);
      },
      (name, ms) => round().tools.push({ name, ms, at: sinceWake() - ms }),
      now,
      (u) => addUsage(round(), u),
      (ms) => (round().backendMs ??= []).push(ms),
    );

    function onEvent(raw: unknown) {
      if (reason) return;
      const e = raw as LiveEvent;
      user.handle(e);
      assistant.handle(e);
      delegation(e).catch((err) => console.warn("Delegation fehlgeschlagen:", err instanceof Error ? err.message : err));
      if (e.type === OUTPUT_AUDIO_DELTA) return output(Buffer.from(String(e.delta), "base64"));
      if (farewell) return;
      if (e.type === SESSION_STARTED) {
        startedAt = now();
        prunePending();
        if (pending.length) firstInputMs ??= sinceWake();
        for (const p of pending) live.appendAudio(p.pcm);
        pending = [];
        limitTimer = setTimeout(() => stopNow("limit"), settings.getLive().sessionMaxS * 1000);
      } else if (e.type === INPUT_TRANSCRIPT_DELTA) {
        userSpoke = true;
        if (speaking) return bargeIn();
        greeting = false;
        if (followUp) setPhase("listening");
        followUp = false;
        restartIdle();
      } else if (e.type === DELEGATION_CREATED) {
        if (speaking) return;
        followUp = false;
        setPhase("thinking");
      }
    }

    function finished(liveEnd: LiveEnd) {
      clearTimeout(idleTimer);
      clearTimeout(farewellTimer);
      stopWord.cancel();
      clearTimeout(limitTimer);
      watchdog.delete(watched);
      open.delete(self);
      if (!reason) {
        reason = "error";
        if (startedAt === null) link.send(error("session_failed", "Sitzung konnte nicht gestartet werden", turnId()));
        setPhase("idle");
      }
      done(self);
      reload();
      user.end();
      assistant.end();
      const endedAt = now();
      onEnd({
        deviceName: currentName(),
        startedAt: new Date(wakeAt).toISOString(),
        endedAt: new Date(endedAt).toISOString(),
        billedSeconds: liveEnd.billedSeconds,
        wallSeconds: (endedAt - wakeAt) / 1000,
        setupMs: startedAt === null ? null : startedAt - wakeAt,
        openMs,
        firstInputMs,
        firstOutputMs,
        outRmsDb: loudOut.samples ? dbfs(Math.sqrt(loudOut.sumSquares / loudOut.samples)) : null,
        outPeakDb: loudOut.samples ? dbfs(loudOut.peak) : null,
        endReason: reason,
        overLimit,
        warm,
        rounds,
      });
    }

    const session = buildSession(greeting, currentName());
    // Ereignisse eines verworfenen Bereitschafts-Sockets zählen nicht mehr.
    const connect = (socket?: WebSocket): LiveSession => {
      const l: LiveSession = openLive({
        url: config.liveWsUrl,
        apiKey: config.openaiApiKey,
        session,
        socket,
        startTimeoutMs: socket ? WARM_START_TIMEOUT_MS : undefined,
        onOpen: () => (openMs = sinceWake()),
        onEvent: (e) => live === l && onEvent(e),
        onEnd(e) {
          if (live !== l) return;
          if (!socket || startedAt !== null || reason) return finished(e);
          // Der Bereitschafts-Socket kam nicht zum Start: frische Verbindung, der Puffer `pending` geht dort hinaus.
          warm = false;
          openMs = null;
          live = connect();
          restartIdle();
        },
      });
      return l;
    };
    const ready = warmSocket?.take();
    let warm = !!ready;
    if (ready) openMs = 0;
    let live = connect(ready);
    const watched = {
      startedAt: wakeAt,
      terminate() {
        if (!reason) setPhase("idle");
        reason = "watchdog";
        overLimit = true;
        live.terminate();
      },
    };
    watchdog.add(watched);

    const self: Conversation = {
      deviceId: link.device.id,
      get ending() {
        return reason !== null;
      },
      wake() {
        if (farewell) return endFarewell(), false;
        followUp = false;
        restartIdle();
        return true;
      },
      input(pcm16k) {
        if (reason || farewell) return;
        if (rms(pcm16k) >= LOUD_RMS) lastLoudInputAt = now();
        const pcm = upsample(pcm16k);
        if (startedAt !== null) {
          firstInputMs ??= sinceWake();
          return live.appendAudio(pcm);
        }
        pending.push({ at: now(), pcm });
        prunePending();
      },
      bargeIn: () => (farewell ? endFarewell() : bargeIn()),
      // Das Fenster des Geräts kann ablaufen, während das Backend noch arbeitet: weiter, und die Phase erneut, weil das Gerät nach flush idle zeigt.
      flush: () => (delegating && !reason ? setPhase("thinking") : void end("follow_up_expired")),
      end,
    };
    open.add(self);
    restartIdle();
    return self;
  }

  const lastWake = new Map<number, number>();
  const links = new Set<DeviceLink>();
  return {
    attach(link: DeviceLink) {
      reload();
      links.add(link);
      warmSocket?.start();
      let turnId = 0;
      let conv: Conversation | null = null;
      link.on("message", (msg) => {
        if (msg === "wake") {
          lastWake.set(link.device.id, now());
          turnId++;
          // vor der Phase: eine laufende Verabschiedung endet mit idle, danach hört die neue Sitzung zu
          const kept = !!conv && !conv.ending && conv.wake();
          link.send(phase("listening", turnId));
          if (kept) return;
          conv = start(link, () => turnId, (c) => void (conv === c && (conv = null)));
          return;
        }
        if (!conv) return;
        if (msg === "interrupt") conv.bargeIn();
        else if (msg === "flush") conv.flush();
        else void conv.end("stop");
      });
      link.on("audio", (pcm) => conv?.input(pcm));
      link.on("close", () => {
        links.delete(link);
        if (!links.size) warmSocket?.stop();
        void conv?.end("disconnect");
      });
    },
    openCount: () => open.size,
    deviceState: (id: number) => ({
      lastWakeAt: lastWake.has(id) ? new Date(lastWake.get(id)!).toISOString() : null,
      sessionOpen: [...open].some((c) => c.deviceId === id),
    }),
    closeAll: async (reason: EndReason) => void (await Promise.all([...open].map((c) => c.end(reason)))),
  };
}
