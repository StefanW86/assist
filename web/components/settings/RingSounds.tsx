import { Play, Plus, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/settings/ConfirmDialog";
import { Field } from "@/components/settings/Field";
import { SectionTitle } from "@/components/settings/SectionTitle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { UnauthorizedError, ValidationError } from "@/lib/api";
import { deleteRingSound, type RingSoundView, type RingTones, ringSoundUrl, SAVE_FAILED, saveRingTones, uploadRingSound } from "@/lib/settings";
import { formatSound } from "@/lib/sounds";

type Errors = { name?: string; file?: string; timer?: string; alarm?: string };

const BUILTIN = "builtin";
const TONES = [
  { key: "timer", label: "Ton für Timer" },
  { key: "alarm", label: "Ton für Wecker" },
] as const;

export function RingSounds({
  initial,
  tones: initialTones,
  onChange,
  onUnauthorized,
}: {
  initial: RingSoundView[];
  tones: RingTones;
  onChange: (sounds: RingSoundView[], tones: RingTones) => void;
  onUnauthorized: () => void;
}) {
  const [sounds, setSounds] = useState(initial);
  const [saved, setSaved] = useState(initialTones);
  const [selected, setSelected] = useState(initialTones);
  const [name, setName] = useState("");
  const [file, setFile] = useState<File>();
  const [errors, setErrors] = useState<Errors>({});
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState<RingSoundView>();
  const [playing, setPlaying] = useState<number>();
  const audio = useRef<HTMLAudioElement | undefined>(undefined);
  const picker = useRef<HTMLInputElement>(null);

  const stop = () => {
    audio.current?.pause();
    audio.current = undefined;
    setPlaying(undefined);
  };
  useEffect(() => stop, []);

  /** Führt die Anfrage aus; bei Fehler Meldung bzw. Abmeldung, Feldfehler an den Feldern. */
  async function attempt<T>(run: () => Promise<T>): Promise<T | undefined> {
    setFailed(false);
    setErrors({});
    try {
      return await run();
    } catch (e) {
      if (e instanceof UnauthorizedError) onUnauthorized();
      else if (e instanceof ValidationError) setErrors(e.errors);
      else setFailed(true);
    }
  }

  function play(sound: RingSoundView) {
    const wasPlaying = playing === sound.id;
    stop();
    if (wasPlaying) return;
    const a = new Audio(ringSoundUrl(sound.id));
    a.onended = stop;
    audio.current = a;
    setPlaying(sound.id);
    a.play().catch(stop);
  }

  async function saveTones() {
    if (await attempt(async () => (await saveRingTones(selected), true))) {
      setSaved(selected);
      onChange(sounds, selected);
    }
  }

  async function upload() {
    if (!file) return;
    const created = await attempt(() => uploadRingSound(name, file));
    if (!created) return;
    const next = [...sounds, created];
    setSounds(next);
    onChange(next, saved);
    setName("");
    setFile(undefined);
  }

  async function remove(sound: RingSoundView) {
    if (!(await attempt(async () => (await deleteRingSound(sound.id), true)))) return;
    if (playing === sound.id) stop();
    const reset = (t: RingTones) => ({ timer: t.timer === sound.id ? null : t.timer, alarm: t.alarm === sound.id ? null : t.alarm });
    const next = sounds.filter((s) => s.id !== sound.id);
    setSounds(next);
    setSelected(reset);
    setSaved(reset(saved));
    onChange(next, reset(saved));
  }

  return (
    <section className="space-y-3">
      <SectionTitle>Klingeltöne</SectionTitle>
      <p className="text-sm text-muted-foreground">
        Der gewählte Ton läuft am Gerät in Schleife, bis du „Stop“ sagst. Kann das Gerät die Datei nicht laden, klingelt der eingebaute Ton.
      </p>
      {failed && (
        <p role="alert" className="text-sm text-[#ff8f9a]">
          {SAVE_FAILED}
        </p>
      )}
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          saveTones();
        }}
      >
        {TONES.map(({ key, label }) => (
          <Field key={key} id={`tone-${key}`} label={label} error={errors[key]}>
            <Select value={selected[key] === null ? BUILTIN : String(selected[key])} onValueChange={(v) => setSelected((t) => ({ ...t, [key]: v === BUILTIN ? null : Number(v) }))}>
              <SelectTrigger id={`tone-${key}`} className="w-full data-[size=default]:h-11">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={BUILTIN} className="min-h-11">
                  Eingebauter Ton
                </SelectItem>
                {sounds.map((s) => (
                  <SelectItem key={s.id} value={String(s.id)} className="min-h-11">
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        ))}
        <Button type="submit" variant="outline" className="h-11">
          Speichern
        </Button>
      </form>
      {sounds.length === 0 ? (
        <p className="rounded-lg border border-dashed border-input px-6 py-8 text-center text-muted-foreground">Noch keine eigenen Töne</p>
      ) : (
        <ul className="space-y-2">
          {sounds.map((s) => (
            <li key={s.id} className="space-y-2 rounded-lg border bg-secondary p-4">
              <div className="min-w-0">
                <p className="truncate font-medium">{s.name}</p>
                <p className="truncate text-sm text-muted-foreground">{formatSound(s)}</p>
              </div>
              <div className="flex gap-2">
                <Button variant="outline" className="h-11 flex-1" aria-label={`${s.name} ${playing === s.id ? "stoppen" : "anhören"}`} onClick={() => play(s)}>
                  {playing === s.id ? <Square /> : <Play />} {playing === s.id ? "Stopp" : "Anhören"}
                </Button>
                <Button variant="outline" className="h-11 flex-1" aria-label={`${s.name} löschen`} onClick={() => setPending(s)}>
                  Löschen
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          upload();
        }}
      >
        <Field id="sound-name" label="Name" error={errors.name}>
          <Input id="sound-name" className="h-11" autoComplete="off" aria-invalid={!!errors.name} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field id="sound-file" label="Datei" error={errors.file} hint="FLAC, MP3 oder WAV, höchstens 2 MB.">
          <div className="flex items-center gap-3">
            <input ref={picker} type="file" accept=".flac,.mp3,.wav,audio/*" className="hidden" onChange={(e) => {
                setFile(e.target.files?.[0]);
                e.target.value = "";
              }} />
            <Button id="sound-file" type="button" variant="outline" className="h-11" onClick={() => picker.current?.click()}>
              Datei wählen
            </Button>
            <span className="min-w-0 truncate text-sm text-muted-foreground">{file?.name ?? "Keine Datei gewählt"}</span>
          </div>
        </Field>
        <Button type="submit" variant="outline" className="h-11" disabled={!name.trim() || !file}>
          <Plus /> Hochladen
        </Button>
      </form>
      {pending && (
        <ConfirmDialog
          title={`${pending.name} löschen?`}
          description="Der Ton wird entfernt."
          action="Löschen"
          destructive
          onOpenChange={(open) => !open && setPending(undefined)}
          onConfirm={() => remove(pending)}
        />
      )}
    </section>
  );
}
