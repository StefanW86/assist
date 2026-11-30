import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";

export function DeleteServerDialog({ name, onConfirm }: { name: string; onConfirm: () => void }) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button type="button" variant="outline" className="h-11 w-full border-[#ff6b7a] text-[#ff8f9a] lg:hidden">
          Server löschen
        </Button>
      </AlertDialogTrigger>
      <AlertDialogTrigger asChild>
        <Button type="button" variant="outline" className="hidden h-11 border-[#ff6b7a] text-[#ff8f9a] lg:inline-flex">
          Löschen
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{name} löschen?</AlertDialogTitle>
          <AlertDialogDescription>
            Der Server und sein gespeicherter Token werden entfernt. Assist kann ab dem nächsten Gespräch nicht mehr darauf zugreifen.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="h-11">Abbrechen</AlertDialogCancel>
          <AlertDialogAction variant="destructive" className="h-11" onClick={onConfirm}>
            Löschen
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
