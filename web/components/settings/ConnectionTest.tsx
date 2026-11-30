import { useState } from "react";
import { Button } from "@/components/ui/button";
import { UnauthorizedError, ValidationError } from "@/lib/api";
import { testServer, type ServerView, type TestResult } from "@/lib/settings";

const PREVIEW = 8;

export function ConnectionTest({
  url,
  token,
  id,
  confirm,
  onUnauthorized,
}: {
  url: string;
  /** wie im Formular: undefined/"" = gespeicherten behalten, null = entfernt */
  token: string | null | undefined;
  id?: number;
  confirm: ServerView["confirm"];
  onUnauthorized: () => void;
}) {
  const [result, setResult] = useState<TestResult>();
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState(false);

  async function run() {
    setBusy(true);
    setAll(false);
    try {
      setResult(await testServer({ url, token: token || undefined, id: token === null ? undefined : id }));
    } catch (err) {
      if (err instanceof UnauthorizedError) onUnauthorized();
      else setResult({ ok: false, error: err instanceof ValidationError ? (err.errors.url ?? "Ungültige Eingabe.") : "Anfrage fehlgeschlagen." });
    } finally {
      setBusy(false);
    }
  }

  const label = busy ? "Teste …" : result?.ok ? "Erneut testen" : "Verbindung testen";
  const button = (
    <Button type="button" variant="outline" className="h-11" disabled={busy} onClick={run}>
      {label}
    </Button>
  );

  if (result?.ok) {
    const reads = result.tools.filter((t) => t.readOnly).length;
    const shown = all ? result.tools : result.tools.slice(0, PREVIEW);
    return (
      <div className="space-y-3 rounded-lg border bg-secondary p-4">
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-2 font-medium">
            <span className="size-2.5 rounded-full bg-[#4ade80]" aria-hidden />
            Verbunden · {result.tools.length} Werkzeuge
          </span>
          {button}
        </div>
        <p className="text-sm text-muted-foreground">
          {reads} lesend, {result.tools.length - reads} schreibend.{confirm === "writes" && " Schreibende fragen vorher nach."}
        </p>
        <ul className="grid gap-1 lg:grid-cols-2">
          {shown.map((t) => (
            <li key={t.name} className="flex items-center justify-between gap-2 font-mono text-sm">
              <span className="truncate">{t.name}</span>
              <span className={t.readOnly ? "text-[#5fb0ff]" : "text-[#fbbf24]"}>{t.readOnly ? "liest" : "schreibt"}</span>
            </li>
          ))}
        </ul>
        {!all && result.tools.length > PREVIEW && (
          <Button type="button" variant="ghost" className="h-11" onClick={() => setAll(true)}>
            Alle {result.tools.length} anzeigen
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-lg border bg-secondary p-4">
      {result && (
        <div role="alert" className="space-y-1 rounded-md border border-[#ff6b7a] p-3 text-sm">
          <p className="font-medium text-[#ff8f9a]">Verbindung fehlgeschlagen</p>
          <p>{result.error}</p>
        </div>
      )}
      {button}
      {result && <p className="text-xs text-muted-foreground">Speichern geht auch ohne erfolgreichen Test.</p>}
    </div>
  );
}
