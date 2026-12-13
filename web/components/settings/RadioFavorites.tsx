import { Plus } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog } from "@/components/settings/ConfirmDialog";
import { Field } from "@/components/settings/Field";
import { SectionTitle } from "@/components/settings/SectionTitle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { UnauthorizedError, ValidationError } from "@/lib/api";
import { createFavorite, deleteFavorite, type FavoriteInput, type RadioFavoriteView, SAVE_FAILED, updateFavorite } from "@/lib/settings";

type Errors = { name?: string; url?: string };

/** Zwei Felder für Name und Adresse; Fehler des Servers stehen am jeweiligen Feld. */
function FavoriteFields({ idPrefix, value, errors, onChange }: { idPrefix: string; value: FavoriteInput; errors: Errors; onChange: (v: FavoriteInput) => void }) {
  return (
    <>
      <Field id={`${idPrefix}-name`} label="Name" error={errors.name}>
        <Input id={`${idPrefix}-name`} className="h-11" autoComplete="off" aria-invalid={!!errors.name} value={value.name} onChange={(e) => onChange({ ...value, name: e.target.value })} />
      </Field>
      <Field id={`${idPrefix}-url`} label="Stream-Adresse" error={errors.url}>
        <Input id={`${idPrefix}-url`} className="h-11" autoComplete="off" inputMode="url" aria-invalid={!!errors.url} value={value.url} onChange={(e) => onChange({ ...value, url: e.target.value })} />
      </Field>
    </>
  );
}

const EMPTY: FavoriteInput = { name: "", url: "" };

export function RadioFavorites({ initial, onUnauthorized }: { initial: RadioFavoriteView[]; onUnauthorized: () => void }) {
  const [favorites, setFavorites] = useState(initial);
  const [draft, setDraft] = useState(EMPTY);
  const [addErrors, setAddErrors] = useState<Errors>({});
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<{ id: number; input: FavoriteInput; errors: Errors }>();
  const [pending, setPending] = useState<RadioFavoriteView>();

  /** Führt die Anfrage aus; bei Fehler Meldung bzw. Abmeldung, Feldfehler an `onInvalid`. */
  async function attempt<T>(run: () => Promise<T>, onInvalid?: (errors: Errors) => void): Promise<T | undefined> {
    setFailed(false);
    try {
      return await run();
    } catch (e) {
      if (e instanceof UnauthorizedError) onUnauthorized();
      else if (e instanceof ValidationError && onInvalid) onInvalid(e.errors);
      else setFailed(true);
    }
  }

  async function add() {
    setAddErrors({});
    const created = await attempt(() => createFavorite(draft), setAddErrors);
    if (!created) return;
    setFavorites((f) => [...f, created]);
    setDraft(EMPTY);
  }

  async function save(id: number, input: FavoriteInput) {
    const updated = await attempt(() => updateFavorite(id, input), (errors) => setEditing({ id, input, errors }));
    if (!updated) return;
    setFavorites((f) => f.map((x) => (x.id === id ? updated : x)));
    setEditing(undefined);
  }

  async function remove(favorite: RadioFavoriteView) {
    if (await attempt(async () => (await deleteFavorite(favorite.id), true))) setFavorites((f) => f.filter((x) => x.id !== favorite.id));
  }

  return (
    <section className="space-y-3">
      <SectionTitle>Radio</SectionTitle>
      <p className="text-sm text-muted-foreground">
        Favoriten treffen beim Sprechen zuerst und stehen in der Ansicht Timer, Wecker, Radio als Knöpfe. Andere Sender sucht Assist bei radio-browser.info.
      </p>
      {failed && (
        <p role="alert" className="text-sm text-[#ff8f9a]">
          {SAVE_FAILED}
        </p>
      )}
      {favorites.length === 0 ? (
        <p className="rounded-lg border border-dashed border-input px-6 py-8 text-center text-muted-foreground">Noch keine Favoriten</p>
      ) : (
        <ul className="space-y-2">
          {favorites.map((f) => (
            <li key={f.id} className="space-y-2 rounded-lg border bg-secondary p-4">
              {editing?.id === f.id ? (
                <form
                  className="space-y-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    save(f.id, editing.input);
                  }}
                >
                  <FavoriteFields idPrefix={`edit-${f.id}`} value={editing.input} errors={editing.errors} onChange={(input) => setEditing({ id: f.id, input, errors: {} })} />
                  <div className="flex gap-2">
                    <Button type="submit" variant="outline" className="h-11 flex-1">
                      Speichern
                    </Button>
                    <Button type="button" variant="outline" className="h-11 flex-1" onClick={() => setEditing(undefined)}>
                      Abbrechen
                    </Button>
                  </div>
                </form>
              ) : (
                <>
                  <div className="min-w-0">
                    <p className="truncate font-medium">{f.name}</p>
                    <p className="truncate text-sm text-muted-foreground">{f.url}</p>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="outline" className="h-11 flex-1" aria-label={`${f.name} bearbeiten`} onClick={() => setEditing({ id: f.id, input: { name: f.name, url: f.url }, errors: {} })}>
                      Bearbeiten
                    </Button>
                    <Button variant="outline" className="h-11 flex-1" aria-label={`${f.name} löschen`} onClick={() => setPending(f)}>
                      Löschen
                    </Button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <FavoriteFields idPrefix="favorite" value={draft} errors={addErrors} onChange={setDraft} />
        <Button type="submit" variant="outline" className="h-11" disabled={!draft.name.trim() || !draft.url.trim()}>
          <Plus /> Favorit hinzufügen
        </Button>
      </form>
      {pending && (
        <ConfirmDialog
          title={`${pending.name} löschen?`}
          description="Der Favorit wird entfernt."
          action="Löschen"
          destructive
          onOpenChange={(open) => !open && setPending(undefined)}
          onConfirm={() => remove(pending)}
        />
      )}
    </section>
  );
}
