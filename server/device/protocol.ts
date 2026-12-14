// Protocol va-pipecat v1: the device does substring matching, not JSON parsing – keep messages compact.

export type DeviceMessage = "wake" | "interrupt" | "stop" | "flush";

export const hello = (followUpMs: number) =>
  JSON.stringify({
    type: "hello",
    protocol: "va-pipecat",
    version: 1,
    phase: "idle",
    audio: { format: "pcm_s16le", input_sample_rate: 16000, output_sample_rate: 24000, channels: 1 },
    capabilities: { barge_in: true, interim_transcripts: false, server_phases: true },
    follow_up_ms: followUpMs,
    follow_up_open_delay_ms: 80,
    wake_open_delay_ms: 0,
    playback_prebuffer_ms: 120,
  });

export const phase = (name: string, turnId: number, extra: Record<string, unknown> = {}) => JSON.stringify({ type: "phase", phase: name, turn_id: turnId, ...extra });

export const ring = (url?: string) => JSON.stringify({ type: "ring", url });

export const interrupt = (reason: "barge_in" | "stopped", turnId: number) => JSON.stringify({ type: "interrupt", reason, turn_id: turnId });

export const error = (code: string, message: string, turnId: number) =>
  JSON.stringify({ type: "error", code, message_b64: Buffer.from(message, "utf8").toString("base64"), recoverable: true, turn_id: turnId });

const MESSAGES: Record<string, DeviceMessage> = { wake: "wake", start: "wake", interrupt: "interrupt", stop: "stop", end: "stop", flush: "flush" };

export function parseDeviceMessage(text: string): DeviceMessage | null {
  try {
    const type = JSON.parse(text)?.type;
    return Object.hasOwn(MESSAGES, type) ? MESSAGES[type] : null;
  } catch {
    return null;
  }
}
