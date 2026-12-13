import { useState } from "react";
import { Field } from "@/components/settings/Field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { UnauthorizedError, ValidationError } from "@/lib/api";
import { type DeviceView, SAVE_FAILED, setDeviceMediaPlayer } from "@/lib/settings";

export function MediaPlayerField({ device, onSaved, onUnauthorized }: { device: DeviceView; onSaved: (device: DeviceView) => void; onUnauthorized: () => void }) {
  const [value, setValue] = useState(device.mediaPlayer ?? "");
  const [error, setError] = useState<string>();
  const id = `media-player-${device.id}`;

  async function save() {
    setError(undefined);
    try {
      onSaved(await setDeviceMediaPlayer(device, value.trim()));
    } catch (e) {
      if (e instanceof UnauthorizedError) onUnauthorized();
      else setError(e instanceof ValidationError ? e.errors.mediaPlayer : SAVE_FAILED);
    }
  }

  return (
    <form
      className="flex items-start gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <Field id={id} label="Media Player in Home Assistant" error={error} hint="Auf diesem Lautsprecher spielt das Radio des Geräts." className="min-w-0 flex-1">
        <Input id={id} className="h-11" autoComplete="off" placeholder="media_player.küche" aria-invalid={!!error} value={value} onChange={(e) => setValue(e.target.value)} />
      </Field>
      <Button type="submit" variant="outline" className="mt-[1.625rem] h-11" disabled={value.trim() === (device.mediaPlayer ?? "")}>
        Speichern
      </Button>
    </form>
  );
}
