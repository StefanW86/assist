import { useState } from "react";
import { SectionTitle } from "@/components/settings/SectionTitle";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { UnauthorizedError } from "@/lib/api";
import { PROMPT_MAX, SAVE_FAILED, savePrompt } from "@/lib/settings";

export function PromptForm({ initial, onUnauthorized }: { initial: string; onUnauthorized: () => void }) {
  const [saved, setSaved] = useState(initial);
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function save() {
    setBusy(true);
    setError(false);
    try {
      await savePrompt(text);
      setSaved(text);
    } catch (e) {
      if (e instanceof UnauthorizedError) onUnauthorized();
      else setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3">
      <SectionTitle>Systemprompt</SectionTitle>
      <Label htmlFor="prompt">Zusatz für den Assistenten</Label>
      <Textarea id="prompt" className="min-h-32" maxLength={PROMPT_MAX} value={text} onChange={(e) => setText(e.target.value)} />
      <p className="text-xs text-muted-foreground">
        Wird an die eingebauten Regeln angehängt · {text.length} / {PROMPT_MAX}
      </p>
      {error && (
        <p role="alert" className="text-sm text-[#ff8f9a]">
          {SAVE_FAILED}
        </p>
      )}
      <Button className="h-11 w-full" disabled={busy || text === saved} onClick={save}>
        Speichern
      </Button>
    </section>
  );
}
