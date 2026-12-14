import { Plus, Smartphone } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog } from "@/components/settings/ConfirmDialog";
import { DeviceAddressDialog } from "@/components/settings/DeviceAddressDialog";
import { MediaPlayerField } from "@/components/settings/MediaPlayerField";
import { Field } from "@/components/settings/Field";
import { SectionTitle } from "@/components/settings/SectionTitle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { UnauthorizedError, ValidationError } from "@/lib/api";
import { createDevice, deleteDevice, type DeviceView, renameDevice, renewDeviceToken, SAVE_FAILED, setDeviceEnabled } from "@/lib/settings";
import { cn } from "@/lib/utils";

type Pending = { kind: "renew" | "delete"; device: DeviceView };

export function DeviceList({ initial, endpoint, onUnauthorized }: { initial: DeviceView[]; endpoint: string | null; onUnauthorized: () => void }) {
  const [devices, setDevices] = useState(initial);
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [renaming, setRenaming] = useState<{ id: number; name: string; error?: string }>();
  const [pending, setPending] = useState<Pending>();
  const [shown, setShown] = useState<{ name: string; token: string }>();

  /** Führt die Anfrage aus; bei Fehler Meldung bzw. Abmeldung und `false`. */
  async function attempt(run: () => Promise<unknown>): Promise<boolean> {
    setFailed(false);
    try {
      await run();
      return true;
    } catch (e) {
      if (e instanceof UnauthorizedError) onUnauthorized();
      else setFailed(true);
      return false;
    }
  }

  async function add() {
    setNameError(undefined);
    setFailed(false);
    try {
      const { device, token } = await createDevice(name);
      setDevices((d) => [...d, device]);
      setName("");
      setShown({ name: device.name, token });
    } catch (e) {
      if (e instanceof UnauthorizedError) onUnauthorized();
      else if (e instanceof ValidationError) setNameError(e.errors.name);
      else setFailed(true);
    }
  }

  async function toggle(device: DeviceView, enabled: boolean) {
    const patch = (on: boolean) => setDevices((d) => d.map((x) => (x.id === device.id ? { ...x, enabled: on } : x)));
    patch(enabled);
    if (!(await attempt(() => setDeviceEnabled(device, enabled)))) patch(device.enabled);
  }

  async function rename(device: DeviceView, name: string) {
    try {
      const updated = await renameDevice(device, name);
      setDevices((d) => d.map((x) => (x.id === device.id ? updated : x)));
      setRenaming(undefined);
    } catch (e) {
      if (e instanceof UnauthorizedError) onUnauthorized();
      else if (e instanceof ValidationError) setRenaming({ id: device.id, name, error: e.errors.name });
      else setFailed(true);
    }
  }

  async function confirm({ kind, device }: Pending) {
    if (kind === "delete") {
      if (await attempt(() => deleteDevice(device.id))) setDevices((d) => d.filter((x) => x.id !== device.id));
      return;
    }
    await attempt(async () => setShown({ name: device.name, token: (await renewDeviceToken(device.id)).token }));
  }

  return (
    <section className="space-y-3">
      <SectionTitle>Geräte</SectionTitle>
      {failed && (
        <p role="alert" className="text-sm text-[#ff8f9a]">
          {SAVE_FAILED}
        </p>
      )}
      {devices.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-input px-6 py-8 text-center">
          <Smartphone className="size-8 text-muted-foreground" />
          <p className="font-medium">Noch keine Geräte</p>
        </div>
      ) : (
        <ul className="space-y-2">
          {devices.map((d) => (
            <li key={d.id} className={cn("space-y-2 rounded-lg border bg-secondary p-4", !d.enabled && "opacity-60")}>
              {renaming?.id === d.id ? (
                <form
                  className="space-y-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    rename(d, renaming.name);
                  }}
                >
                  <Field id={`rename-${d.id}`} label={`Neuer Name für ${d.name}`} error={renaming.error}>
                    <Input
                      id={`rename-${d.id}`}
                      className="h-11"
                      autoComplete="off"
                      autoFocus
                      aria-invalid={!!renaming.error}
                      value={renaming.name}
                      onChange={(e) => setRenaming({ id: d.id, name: e.target.value })}
                    />
                  </Field>
                  <div className="flex gap-2">
                    <Button type="submit" variant="outline" className="h-11 flex-1">
                      Speichern
                    </Button>
                    <Button type="button" variant="outline" className="h-11 flex-1" onClick={() => setRenaming(undefined)}>
                      Abbrechen
                    </Button>
                  </div>
                </form>
              ) : (
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium">{d.name}</span>
                  <Switch aria-label={`${d.name} aktiv`} checked={d.enabled} onCheckedChange={(on) => toggle(d, on)} />
                </div>
              )}
              {!renaming && <MediaPlayerField device={d} onSaved={(updated) => setDevices((all) => all.map((x) => (x.id === d.id ? updated : x)))} onUnauthorized={onUnauthorized} />}
              <div className="flex gap-2">
                <Button variant="outline" className="h-11 flex-1" aria-label={`${d.name} umbenennen`} onClick={() => setRenaming({ id: d.id, name: d.name })}>
                  Umbenennen
                </Button>
                <Button variant="outline" className="h-11 flex-1" aria-label={`Token neu für ${d.name}`} onClick={() => setPending({ kind: "renew", device: d })}>
                  Token neu
                </Button>
                <Button variant="outline" className="h-11 flex-1" aria-label={`${d.name} löschen`} onClick={() => setPending({ kind: "delete", device: d })}>
                  Löschen
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex items-start gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <Field id="device-name" label="Name des Geräts" error={nameError} className="min-w-0 flex-1">
          <Input id="device-name" className="h-11" autoComplete="off" aria-invalid={!!nameError} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Button type="submit" variant="outline" className="mt-[1.625rem] h-11" disabled={!name.trim()}>
          <Plus /> Gerät hinzufügen
        </Button>
      </form>
      {pending && (
        <ConfirmDialog
          title={pending.kind === "delete" ? `${pending.device.name} löschen?` : `Token für ${pending.device.name} erneuern?`}
          description={
            pending.kind === "delete"
              ? "Das Gerät und sein Token werden entfernt. Es kann sich nicht mehr verbinden."
              : "Das Gerät wird getrennt. Das alte Token gilt nicht mehr, die neue Adresse musst du in secrets.yaml eintragen."
          }
          action={pending.kind === "delete" ? "Löschen" : "Token neu"}
          destructive={pending.kind === "delete"}
          onOpenChange={(open) => !open && setPending(undefined)}
          onConfirm={() => confirm(pending)}
        />
      )}
      {shown && <DeviceAddressDialog name={shown.name} endpoint={endpoint} token={shown.token} onClose={() => setShown(undefined)} />}
    </section>
  );
}
