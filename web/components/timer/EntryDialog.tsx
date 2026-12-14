import { useState } from "react";
import { Field } from "@/components/settings/Field";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { UnauthorizedError, ValidationError } from "@/lib/api";
import {
  createEntry,
  emptyForm,
  entryToForm,
  type Entry,
  type Form,
  type ScheduleData,
  updateEntry,
} from "@/lib/schedule";

const WEEKDAYS = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
const FULL = [
  "Montag",
  "Dienstag",
  "Mittwoch",
  "Donnerstag",
  "Freitag",
  "Samstag",
  "Sonntag",
];

const Choice = ({ value, label }: { value: string; label: string }) => (
  <Label className="min-h-11 gap-2">
    <RadioGroupItem value={value} />
    {label}
  </Label>
);

export function EntryDialog({
  entry,
  devices,
  onClose,
  onSaved,
  onUnauthorized,
}: {
  entry?: Entry;
  devices: ScheduleData["devices"];
  onClose: () => void;
  onSaved: () => void;
  onUnauthorized: () => void;
}) {
  const [form, setForm] = useState<Form>(() =>
    entry
      ? entryToForm(entry)
      : emptyForm("timer", String(devices[0]?.id ?? "")),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
  const invalid = (k: string) =>
    errors[k]
      ? { "aria-invalid": true, "aria-describedby": `f-${k}-error` }
      : {};

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setErrors({});
    setFailed(false);
    try {
      await (entry ? updateEntry(entry.id, form) : createEntry(form));
      onSaved();
    } catch (err) {
      if (err instanceof UnauthorizedError) onUnauthorized();
      else if (err instanceof ValidationError) setErrors(err.errors);
      else setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  const timer = form.kind === "timer";
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>
            {entry
              ? timer
                ? "Timer bearbeiten"
                : "Wecker bearbeiten"
              : "Timer oder Wecker"}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="space-y-4">
          <RadioGroup
            value={form.kind}
            onValueChange={(v) => set({ kind: v as Form["kind"] })}
            disabled={!!entry}
            className="flex gap-4"
            aria-label="Art"
          >
            <Choice value="timer" label="Timer" />
            <Choice value="alarm" label="Wecker" />
          </RadioGroup>
          {timer ? (
            <Field id="f-durationS" label="Dauer" error={errors.durationS}>
              <div className="grid grid-cols-3 gap-2">
                {(["hours", "minutes", "seconds"] as const).map((k, i) => (
                  <Input
                    key={k}
                    id={i === 0 ? "f-durationS" : undefined}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    className="h-11"
                    placeholder={["Stunden", "Minuten", "Sekunden"][i]}
                    aria-label={["Stunden", "Minuten", "Sekunden"][i]}
                    value={form[k]}
                    onChange={(e) => set({ [k]: e.target.value })}
                    {...invalid("durationS")}
                  />
                ))}
              </div>
            </Field>
          ) : (
            <Field id="f-time" label="Uhrzeit" error={errors.time}>
              <Input
                id="f-time"
                type="time"
                className="h-11"
                value={form.time}
                onChange={(e) => set({ time: e.target.value })}
                {...invalid("time")}
              />
            </Field>
          )}
          <Field id="f-name" label="Name" error={errors.name}>
            <Input
              id="f-name"
              className="h-11"
              placeholder={timer ? "Timer" : "Wecker"}
              value={form.name}
              onChange={(e) => set({ name: e.target.value })}
              {...invalid("name")}
            />
          </Field>
          <Field id="f-device" label="Gerät" error={errors.deviceId}>
            <Select
              value={form.deviceId}
              onValueChange={(v) => set({ deviceId: v })}
            >
              <SelectTrigger
                id="f-device"
                className="h-11 w-full data-[size=default]:h-11"
                {...invalid("deviceId")}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {devices.map((d) => (
                  <SelectItem key={d.id} value={String(d.id)}>
                    {d.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          {!timer && (
            <>
              <RadioGroup
                value={form.repeat}
                onValueChange={(v) => set({ repeat: v as Form["repeat"] })}
                className="flex gap-4"
                aria-label="Wiederholung"
              >
                <Choice value="once" label="Einmalig" />
                <Choice value="weekly" label="Wiederkehrend" />
              </RadioGroup>
              {form.repeat === "once" ? (
                <Field
                  id="f-date"
                  label="Datum"
                  error={errors.date}
                  hint="Leer: nächstes Vorkommen der Uhrzeit"
                >
                  <Input
                    id="f-date"
                    type="date"
                    className="h-11"
                    value={form.date}
                    onChange={(e) => set({ date: e.target.value })}
                    {...invalid("date")}
                  />
                </Field>
              ) : (
                <Field
                  id="f-weekdays"
                  label="Wochentage"
                  error={errors.weekdays}
                >
                  <ToggleGroup
                    type="multiple"
                    value={form.weekdays.map(String)}
                    onValueChange={(v) =>
                      set({ weekdays: v.map(Number).sort((a, b) => a - b) })
                    }
                    aria-label="Wochentage"
                  >
                    {WEEKDAYS.map((d, i) => (
                      <ToggleGroupItem
                        key={d}
                        value={String(i + 1)}
                        aria-label={FULL[i]}
                      >
                        {d}
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                </Field>
              )}
            </>
          )}
          {failed && (
            <p role="alert" className="text-sm text-[#ff8f9a]">
              Speichern fehlgeschlagen
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              className="h-11"
              onClick={onClose}
            >
              Abbrechen
            </Button>
            <Button type="submit" className="h-11" disabled={saving}>
              Speichern
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
