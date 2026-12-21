import { useState } from "react";
import { Field } from "@/components/settings/Field";
import { SectionTitle } from "@/components/settings/SectionTitle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { UnauthorizedError, ValidationError } from "@/lib/api";
import { type LiveSettings, SAVE_FAILED, saveLive } from "@/lib/settings";

const MODELS = [
  { value: "gpt-live-1.2", label: "gpt-live-1.2" },
  { value: "gpt-live-1.1", label: "gpt-live-1.1" },
  { value: "gpt-live-1", label: "gpt-live-1 (abgekündigt)" },
] as const;

const BACKEND_MODELS = [
  { value: "gpt-6-luna", label: "gpt-6-luna" },
  { value: "gpt-6-sol", label: "gpt-6-sol (für komplexere Aufgaben)" },
] as const;

const BACKEND_EFFORTS: { value: LiveSettings["backendEffort"]; label: string }[] = [
  { value: "none", label: "Aus" },
  { value: "low", label: "Niedrig" },
  { value: "medium", label: "Mittel" },
  { value: "high", label: "Hoch" },
];

const SWITCHES = [
  { key: "deviceGreeting", label: "Begrüßung am Gerät", hint: "Der Assistent begrüßt nach dem Aktivierungswort mit einem kurzen Satz. Kostet je Gespräch einige Sekunden Live-Zeit." },
  { key: "deviceFarewell", label: "Verabschiedung am Gerät", hint: "Der Assistent verabschiedet sich nach „Danke“ oder Schweigen, bevor die Sitzung endet. Kostet je Gespräch einige Sekunden Live-Zeit." },
] as const;

const NUMBERS = [
  { key: "followUpS", label: "Nachfrage-Fenster", hint: "Sekunden (2–30), in denen der Assistent nach einer Antwort weiter zuhört." },
  { key: "sessionMaxS", label: "Obergrenze je Sitzung", hint: "Sekunden (30–600), nach denen eine Sitzung endet." },
  { key: "browserIdleS", label: "Leerlauf im Browser", hint: "Sekunden (5–300) ohne Sprache, bis der Browser die Sitzung beendet." },
  { key: "deviceGainPct", label: "Verstärkung am Gerät", hint: "Prozent (100–800): 100 = Normalwert, die Stimme ist an die Musik angeglichen; höhere Werte heben sie weiter an. Gilt ab dem nächsten Gespräch." },
] as const;

export function LiveForm({ initial, onUnauthorized }: { initial: LiveSettings; onUnauthorized: () => void }) {
  const [saved, setSaved] = useState(initial);
  const [model, setModel] = useState(initial.model);
  const [backendModel, setBackendModel] = useState(initial.backendModel);
  const [backendEffort, setBackendEffort] = useState(initial.backendEffort);
  const [switches, setSwitches] = useState({ deviceGreeting: initial.deviceGreeting, deviceFarewell: initial.deviceFarewell });
  const [numbers, setNumbers] = useState(() => Object.fromEntries(NUMBERS.map(({ key }) => [key, String(initial[key])])));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  const current: LiveSettings = { model, backendModel, backendEffort, ...switches, followUpS: Number(numbers.followUpS), sessionMaxS: Number(numbers.sessionMaxS), browserIdleS: Number(numbers.browserIdleS), deviceGainPct: Number(numbers.deviceGainPct) };
  const dirty = (Object.keys(current) as (keyof LiveSettings)[]).some((k) => current[k] !== saved[k]);

  async function save() {
    setBusy(true);
    setErrors({});
    setFailed(false);
    try {
      await saveLive(current);
      setSaved(current);
    } catch (e) {
      if (e instanceof UnauthorizedError) onUnauthorized();
      else if (e instanceof ValidationError) setErrors(e.errors);
      else setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3">
      <SectionTitle>Sprachsitzung</SectionTitle>
      <Field id="live-model" label="Modell" error={errors.model}>
        <Select value={model} onValueChange={(v) => setModel(v as LiveSettings["model"])}>
          <SelectTrigger id="live-model" className="w-full data-[size=default]:h-11">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {MODELS.map((m) => (
              <SelectItem key={m.value} value={m.value} className="min-h-11">
                {m.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field id="live-backend-model" label="Backend-Modell" error={errors.backendModel} hint="Beantwortet Fragen und führt Werkzeuge aus; gilt ab dem nächsten Gespräch.">
        <Select value={backendModel} onValueChange={(v) => setBackendModel(v as LiveSettings["backendModel"])}>
          <SelectTrigger id="live-backend-model" className="w-full data-[size=default]:h-11">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {BACKEND_MODELS.map((m) => (
              <SelectItem key={m.value} value={m.value} className="min-h-11">
                {m.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field id="live-backend-effort" label="Reasoning des Backends" error={errors.backendEffort} hint="Weniger Reasoning antwortet schneller; gilt ab dem nächsten Gespräch.">
        <Select value={backendEffort} onValueChange={(v) => setBackendEffort(v as LiveSettings["backendEffort"])}>
          <SelectTrigger id="live-backend-effort" className="w-full data-[size=default]:h-11">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {BACKEND_EFFORTS.map((e) => (
              <SelectItem key={e.value} value={e.value} className="min-h-11">
                {e.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {NUMBERS.map(({ key, label, hint }) => (
        <Field key={key} id={key} label={label} error={errors[key]} hint={hint}>
          <Input
            id={key}
            type="number"
            inputMode="numeric"
            className="h-11"
            aria-invalid={!!errors[key]}
            value={numbers[key]}
            onChange={(e) => setNumbers((n) => ({ ...n, [key]: e.target.value }))}
          />
        </Field>
      ))}
      {SWITCHES.map(({ key, label, hint }) => (
        <div key={key} className="space-y-1">
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor={key}>{label}</Label>
            <Switch id={key} checked={switches[key]} onCheckedChange={(on) => setSwitches((s) => ({ ...s, [key]: on }))} />
          </div>
          <p className="text-xs text-muted-foreground">{hint}</p>
          {errors[key] && <p className="text-sm text-[#ff8f9a]">{errors[key]}</p>}
        </div>
      ))}
      {failed && (
        <p role="alert" className="text-sm text-[#ff8f9a]">
          {SAVE_FAILED}
        </p>
      )}
      <Button className="h-11 w-full" disabled={busy || !dirty} onClick={save}>
        Speichern
      </Button>
    </section>
  );
}
