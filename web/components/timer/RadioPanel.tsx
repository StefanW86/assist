import { Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { SectionTitle } from "@/components/settings/SectionTitle";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { UnauthorizedError } from "@/lib/api";
import {
  loadRadio,
  playFavorite,
  RELOAD_MS,
  type RadioData,
  type RadioDevice,
  radioView,
  setVolume,
  stopRadio,
} from "@/lib/radio";

const link = "text-sm text-[#7fb6ff] underline";

function Device({
  d,
  favorites,
  error,
  onPlay,
  onStop,
  onVolume,
}: {
  d: RadioDevice;
  favorites: RadioData["favorites"];
  error?: string;
  onPlay: (favoriteId: number) => void;
  onStop: () => void;
  onVolume: (pct: number) => void;
}) {
  const view = radioView(d);
  const [drag, setDrag] = useState<number | null>(null);
  const volume = drag ?? d.volumePct ?? 0;
  return (
    <li className="space-y-3 rounded-lg border bg-secondary p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">{d.name}</span>
        <span className={`text-sm ${d.connected ? "text-[#7fb6ff]" : "text-[#ffcf8f]"}`}>
          {d.connected ? "verbunden" : "nicht verbunden"}
        </span>
      </div>
      {view.title && (
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm text-muted-foreground">Läuft gerade</p>
            <p className="truncate font-medium">{view.title}</p>
          </div>
          <Button variant="outline" className="h-11" onClick={onStop}>
            <Square className="size-4" aria-hidden />
            Stopp
          </Button>
        </div>
      )}
      {view.hint && <p className="text-sm text-muted-foreground">{view.hint}</p>}
      {!d.hasMediaPlayer && (
        <a href="#settings/geraete" className={link}>
          Media Player zuordnen
        </a>
      )}
      {view.controls && (
        <>
          <div>
            <p className="text-sm text-muted-foreground">Lautstärke {volume} %</p>
            <Slider
              aria-label="Lautstärke"
              min={0}
              max={100}
              step={1}
              value={[volume]}
              onValueChange={([v]) => setDrag(v)}
              onValueCommit={([v]) => {
                onVolume(v);
                setDrag(null);
              }}
            />
          </div>
          {favorites.length ? (
            <div className="flex flex-wrap gap-2">
              {favorites.map((f) => {
                const active = d.state === "playing" && d.station === f.name;
                return (
                  <Button
                    key={f.id}
                    variant={active ? "default" : "outline"}
                    className="h-11"
                    aria-pressed={active}
                    onClick={() => onPlay(f.id)}
                  >
                    {f.name}
                  </Button>
                );
              })}
            </div>
          ) : (
            <a href="#settings/radio" className={link}>
              Radio-Favoriten einrichten
            </a>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="text-sm text-[#ff8f9a]">
          {error}
        </p>
      )}
    </li>
  );
}

export function RadioPanel({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [data, setData] = useState<RadioData | null>(null);
  const [failed, setFailed] = useState(false);
  const [errors, setErrors] = useState<Record<number, string>>({});
  const alive = useRef(true);

  const fail = (e: unknown) =>
    e instanceof UnauthorizedError ? onUnauthorized() : setFailed(true);
  const load = () =>
    loadRadio().then((value) => {
      if (!alive.current) return;
      setData(value);
      setFailed(false);
    }, fail);
  const act = (deviceId: number, message: string, p: Promise<unknown>) =>
    p.then(
      () => setErrors((e) => ({ ...e, [deviceId]: "" })),
      (e) =>
        e instanceof UnauthorizedError
          ? onUnauthorized()
          : setErrors((all) => ({ ...all, [deviceId]: message })),
    ).then(load);

  useEffect(() => {
    alive.current = true;
    void load();
    const reload = setInterval(load, RELOAD_MS);
    return () => {
      alive.current = false;
      clearInterval(reload);
    };
  }, []);

  return (
    <div className="min-w-0 space-y-6">
      {failed && (
        <p role="alert" className="text-sm text-[#ff8f9a]">
          Radio laden fehlgeschlagen
        </p>
      )}
      {data &&
        (data.devices.length ? (
          <section className="space-y-3">
            <SectionTitle>Radio</SectionTitle>
            <ul className="space-y-2">
              {data.devices.map((d) => (
                <Device
                  key={d.id}
                  d={d}
                  favorites={data.favorites}
                  error={errors[d.id]}
                  onPlay={(f) =>
                    act(d.id, "Radio konnte nicht gestartet werden", playFavorite(d.id, f))
                  }
                  onStop={() =>
                    act(d.id, "Radio konnte nicht gestoppt werden", stopRadio(d.id))
                  }
                  onVolume={(v) =>
                    act(d.id, "Lautstärke konnte nicht geändert werden", setVolume(d.id, v))
                  }
                />
              ))}
            </ul>
          </section>
        ) : (
          <section className="space-y-3">
            <SectionTitle>Radio</SectionTitle>
            <p className="text-sm text-muted-foreground">
              Radio läuft auf einem Gerät.{" "}
              <a href="#settings/geraete" className={link}>
                Gerät hinzufügen
              </a>
            </p>
          </section>
        ))}
    </div>
  );
}
