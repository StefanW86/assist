import type { Page } from "@playwright/test";

/** Ersetzt Mikrofon und RTCPeerConnection: Datenkanal öffnet sich, sendet session.started, beantwortet session.close mit session.closed (7 s). */
export async function installFakeRtc(page: Page): Promise<void> {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext();
      const dest = ctx.createMediaStreamDestination();
      ctx.createOscillator().connect(dest);
      return dest.stream;
    };
    const live = { sent: [] as any[], emit: (_event: object) => {} };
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
