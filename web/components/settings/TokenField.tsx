import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** `value`: undefined = gespeicherten Token behalten, null = entfernen, String = neu. */
export function TokenField({
  hasToken,
  value,
  error,
  onChange,
}: {
  hasToken: boolean;
  value: string | null | undefined;
  error?: string;
  onChange: (v: string | null | undefined) => void;
}) {
  const stored = hasToken && value === undefined;
  return (
    <div className="space-y-2">
      <Label htmlFor={stored ? undefined : "token"}>Bearer-Token (optional)</Label>
      {stored ? (
        <div className="flex items-center gap-2 rounded-lg border bg-secondary p-2 pl-3">
          <Lock className="size-4 text-muted-foreground" />
          <span className="mr-auto text-sm">Gesetzt</span>
          <Button type="button" variant="outline" className="h-11" onClick={() => onChange("")}>
            Ersetzen
          </Button>
          <Button type="button" variant="outline" className="h-11" onClick={() => onChange(null)}>
            Entfernen
          </Button>
        </div>
      ) : (
        <Input
          id="token"
          type="password"
          autoComplete="off"
          className="h-11"
          aria-invalid={!!error}
          value={value ?? ""}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      {error && <p className="text-sm text-[#ff8f9a]">{error}</p>}
      <p className="text-xs text-muted-foreground">Wird verschlüsselt gespeichert und nie wieder angezeigt.</p>
    </div>
  );
}
