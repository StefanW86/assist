import { useState } from "react";
import { Field } from "@/components/settings/Field";
import { SectionTitle } from "@/components/settings/SectionTitle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { UnauthorizedError, ValidationError } from "@/lib/api";
import { type LiveSettings, SAVE_FAILED, saveLive } from "@/lib/settings";

const MODELS = [
  { value: "gpt-live-1.1", label: "gpt-live-1.1" },
  { value: "gpt-live-1", label: "gpt-live-1 (abgekündigt)" },
] as const;

const NUMBERS = [
  { key: "followUpS", label: "Nachfrage-Fenster", hint: "Sekunden (2–30), in denen der Assistent nach einer Antwort weiter zuhört." },
  { key: "sessionMaxS", label: "Obergrenze je Sitzung", hint: "Sekunden (30–600), nach denen eine Sitzung endet." },
  { key: "browserIdleS", label: "Leerlauf im Browser", hint: "Sekunden (5–300) ohne Sprache, bis der Browser die Sitzung beendet." },
] as const;

export function LiveForm({ initial, onUnauthorized }: { initial: LiveSettings; onUnauthorized: () => void }) {
  const [saved, setSaved] = useState(initial);
  const [model, setModel] = useState(initial.model);
  const [numbers, setNumbers] = useState(() => Object.fromEntries(NUMBERS.map(({ key }) => [key, String(initial[key])])));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  const current: LiveSettings = { model, followUpS: Number(numbers.followUpS), sessionMaxS: Number(numbers.sessionMaxS), browserIdleS: Number(numbers.browserIdleS) };
  const dirty = JSON.stringify(current) !== JSON.stringify(saved);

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
