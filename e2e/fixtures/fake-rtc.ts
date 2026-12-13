import type { Page } from "@playwright/test";

/** Ersetzt das Mikrofon durch einen synthetischen Ton (der Docker-Browser hat keins und übernimmt keine Fake-Media-Schalter). */
export async function installFakeMic(page: Page): Promise<void> {
  await page.addInitScript(() => {
    // Am Prototyp statt an navigator.mediaDevices: WebKit legt das Objekt nach einer Speicherbereinigung neu an, ein eigenes Feld ginge verloren
    MediaDevices.prototype.getUserMedia = async () => {
      const ctx = new AudioContext();
      const dest = ctx.createMediaStreamDestination();
      ctx.createOscillator().connect(dest);
      return dest.stream;
    };
  });
}

/** Ersetzt Mikrofon und RTCPeerConnection: Datenkanal öffnet sich, sendet session.started, liefert einen Remote-Ton (live.speak), beantwortet session.close mit session.closed (7 s). */
export async function installFakeRtc(page: Page): Promise<void> {
  await installFakeMic(page);
  await page.addInitScript(() => {
    const live = { sent: [] as any[], emit: (_event: object) => {}, speak: (_on: boolean) => {} };
    (window as any).__live = live;
    class FakePeerConnection {
      iceGatheringState = "complete";
      connectionState = "new";
      localDescription = { type: "offer", sdp: "v=0" };
      ontrack: unknown = null;
      onconnectionstatechange: unknown = null;
      addTrack() {}
      addEventListener() {}
      close() {}
      async createOffer() {
        return this.localDescription;
      }
      async setLocalDescription() {}
      async setRemoteDescription() {
        // Remote-Ton: ein Oszillator, den live.speak(true/false) hörbar bzw. stumm schaltet
        const ctx = new AudioContext();
        const dest = ctx.createMediaStreamDestination();
        const gain = ctx.createGain();
        gain.gain.value = 0;
        const osc = ctx.createOscillator();
        osc.connect(gain).connect(dest);
        osc.start();
        live.speak = (on) => (gain.gain.value = on ? 1 : 0);
        (this.ontrack as ((e: object) => void) | null)?.({ track: dest.stream.getAudioTracks()[0] });
        setTimeout(() => live.emit({ type: "session.started" }), 0);
      }
      createDataChannel() {
        const dc: any = {
          readyState: "open",
          onmessage: null,
          send(raw: string) {
            const event = JSON.parse(raw);
            live.sent.push(event);
            if (event.type === "session.close") setTimeout(() => live.emit({ type: "session.closed", usage: { seconds: 7 } }), 0);
          },
        };
        live.emit = (event) => dc.onmessage?.({ data: JSON.stringify(event) });
        return dc;
      }
    }
    (window as any).RTCPeerConnection = FakePeerConnection;
  });
}

export const fakeSession = (idleS: number) => ({ json: { sdp: "v=0", id: "live_x", unreachable: [], limits: { idleS, maxS: 600 } } });
