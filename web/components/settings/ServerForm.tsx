import { useState } from "react";
import { ConnectionTest } from "@/components/settings/ConnectionTest";
import { DeleteServerDialog } from "@/components/settings/DeleteServerDialog";
import { TokenField } from "@/components/settings/TokenField";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { UnauthorizedError, ValidationError } from "@/lib/api";
import { SAVE_FAILED, saveServer, type ServerView } from "@/lib/settings";
import { cn } from "@/lib/utils";

const MODES = [
  { value: "proxy", title: "Über Assist-Server", text: "Auch für Server im Heimnetz. Der Token bleibt auf dem Assist-Server. Nicht bei Telefonaten." },
  { value: "direct", title: "Direkt über OpenAI", text: "Nur öffentliche https-Adressen. Der Token wird an OpenAI übergeben. Auch bei Telefonaten." },
] as const;

const CONFIRMS = [
  { value: "never", label: "Nie" },
  { value: "writes", label: "Nur schreibende Werkzeuge" },
  { value: "always", label: "Immer" },
] as const;

type Errors = Partial<Record<"name" | "url" | "description" | "token" | "mode" | "confirm", string>>;

const EMPTY = { name: "", url: "", description: "", mode: "proxy", confirm: "writes" } as const;

function Field({ id, label, error, hint, className, children }: { id: string; label: string; error?: string; hint?: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={cn("space-y-2", className)}>
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error && (
        <p id={`${id}-error`} className="text-sm text-[#ff8f9a]">
          {error}
        </p>
      )}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function ServerForm({
  server,
  onSaved,
  onToggle,
  onDelete,
  onUnauthorized,
}: {
  server?: ServerView;
  onSaved: (s: ServerView, wasNew: boolean) => void;
  onToggle: (s: ServerView, enabled: boolean) => void;
  onDelete: (s: ServerView) => void;
  onUnauthorized: () => void;
}) {
  const initial = server ?? EMPTY;
  const [form, setForm] = useState(initial);
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [errors, setErrors] = useState<Errors>({});
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));
  const invalid = (k: keyof Errors) => ({ "aria-invalid": !!errors[k], "aria-describedby": errors[k] ? `${k}-error` : undefined });

  const setMode = (mode: ServerView["mode"]) => {
    set("mode", mode);
    setErrors(({ mode: _, ...rest }) => rest);
  };

  const reset = () => {
    setForm(initial);
    setToken(undefined);
    setErrors({});
    setFailed(false);
  };

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setFailed(false);
    try {
      const { name, url, description, mode, confirm } = form;
      const saved = await saveServer(server?.id ?? "new", { name, url, description, mode, confirm, enabled: server?.enabled ?? true, token });
      setToken(undefined);
      onSaved(saved, !server);
    } catch (err) {
      if (err instanceof ValidationError) setErrors(err.errors);
      else if (err instanceof UnauthorizedError) onUnauthorized();
      else setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="grid w-full gap-5 self-start text-left lg:grid-cols-2">
      <div className="flex items-center justify-between gap-3 lg:col-span-2">
        <h2 className="text-lg font-medium">
          {server ? (
            <>
              <span className="lg:hidden">{server.name}</span>
              <span className="hidden lg:inline">{server.name} bearbeiten</span>
            </>
          ) : (
            "Neuer Server"
          )}
        </h2>
        {server && (
          <div className="hidden items-center gap-4 lg:flex">
            <label className="flex items-center gap-2 text-sm">
              Aktiv
              <Switch checked={server.enabled} onCheckedChange={(on) => onToggle(server, on)} />
            </label>
            <Button type="button" variant="outline" className="h-11 border-[#ff6b7a] text-[#ff8f9a]" onClick={() => setDeleting(true)}>
              Löschen
            </Button>
          </div>
        )}
      </div>
      <Field id="name" label="Name" error={errors.name}>
        <Input id="name" className="h-11" value={form.name} onChange={(e) => set("name", e.target.value)} {...invalid("name")} />
      </Field>
      <Field id="url" label="URL" error={errors.url}>
        <Input id="url" type="url" inputMode="url" className="h-11" value={form.url} onChange={(e) => set("url", e.target.value)} {...invalid("url")} />
      </Field>
      <Field id="description" label="Beschreibung" error={errors.description} hint="Sagt dem Assistenten, wann er diesen Server nutzt." className="lg:col-span-2">
        <Textarea id="description" value={form.description} onChange={(e) => set("description", e.target.value)} {...invalid("description")} />
      </Field>
      <TokenField hasToken={!!server?.hasToken} value={token} error={errors.token} onChange={setToken} />

      <fieldset className="space-y-2 lg:order-1 lg:col-span-2">
        <legend className="mb-2 text-sm font-medium">Verbindung</legend>
        <RadioGroup value={form.mode} onValueChange={(v) => setMode(v as ServerView["mode"])} className="gap-2 lg:grid-cols-2 lg:gap-3">
          {MODES.map((m) => {
            const bad = errors.mode && form.mode === m.value;
            return (
              <label
                key={m.value}
                className={cn("flex cursor-pointer gap-3 rounded-lg border bg-secondary p-4", form.mode === m.value && "border-[#5fb0ff]", bad && "border-[#ff6b7a]")}
              >
                <RadioGroupItem value={m.value} className="mt-1 size-5" />
                <span className="space-y-1">
                  <span className="block font-medium">{m.title}</span>
                  <span className="block text-sm text-muted-foreground">{m.text}</span>
                  {bad && <span className="block text-sm text-[#ff8f9a]">{errors.mode}</span>}
                </span>
              </label>
            );
          })}
        </RadioGroup>
      </fieldset>

      <Field id="confirm" label="Bestätigung vor dem Ausführen" error={errors.confirm} hint="Assist fragt per Sprache „Soll ich wirklich …?“ und führt erst nach einem Ja aus.">
        <Select value={form.confirm} onValueChange={(v) => set("confirm", v as ServerView["confirm"])}>
          <SelectTrigger id="confirm" className="w-full data-[size=default]:h-11">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CONFIRMS.map((c) => (
              <SelectItem key={c.value} value={c.value} className="min-h-11">
                {c.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <div className="space-y-5 lg:order-2 lg:col-span-2">
        <ConnectionTest url={form.url} token={token} id={server?.id} confirm={form.confirm} onUnauthorized={onUnauthorized} />

        {failed && (
          <p role="alert" className="text-sm text-[#ff8f9a]">
            {SAVE_FAILED}
          </p>
        )}
        <div className="flex flex-col gap-3 lg:flex-row-reverse lg:justify-start">
          <Button type="submit" className="h-11 w-full lg:w-auto" disabled={busy}>
            Speichern
          </Button>
          {server && (
            <>
              <Button type="button" variant="ghost" className="hidden h-11 lg:inline-flex" onClick={reset}>
                Verwerfen
              </Button>
              <Button type="button" variant="outline" className="h-11 w-full border-[#ff6b7a] text-[#ff8f9a] lg:hidden" onClick={() => setDeleting(true)}>
                Server löschen
              </Button>
            </>
          )}
        </div>
      </div>
      {server && <DeleteServerDialog name={server.name} open={deleting} onOpenChange={setDeleting} onConfirm={() => onDelete(server)} />}
    </form>
  );
}
