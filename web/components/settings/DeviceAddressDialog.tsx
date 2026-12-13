import { Check, Copy } from "lucide-react";
import { useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { deviceAddress } from "@/lib/settings";

/** Zeigt die Adresse (bzw. nur das Token) einmalig; beim Schließen ist sie weg. */
export function DeviceAddressDialog({ name, endpoint, token, onClose }: { name: string; endpoint: string | null; token: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const address = deviceAddress(endpoint, token);

  async function copy() {
    await navigator.clipboard.writeText(address);
    setCopied(true);
  }

  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Adresse für {name}</AlertDialogTitle>
          <AlertDialogDescription>Die Adresse wird nur jetzt angezeigt. Trage sie in secrets.yaml ein.</AlertDialogDescription>
        </AlertDialogHeader>
        <code data-testid="device-address" className="block rounded-lg border bg-secondary p-3 text-sm break-all">
          {address}
        </code>
        {!endpoint && <p className="text-sm text-muted-foreground">DEVICE_PORT und DEVICE_BIND sind nicht gesetzt</p>}
        <AlertDialogFooter>
          <Button variant="outline" className="h-11" onClick={copy}>
            {copied ? <Check /> : <Copy />} {copied ? "Kopiert" : "Kopieren"}
          </Button>
          <AlertDialogAction className="h-11">Schließen</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
