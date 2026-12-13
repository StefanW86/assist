import { Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { postJson } from "@/lib/api";

export function SystemSection({ onUnauthorized }: { onUnauthorized: () => void }) {
  async function logout() {
    await postJson("/api/logout", {}).catch(() => {});
    location.hash = "";
    onUnauthorized();
  }

  return (
    <div className="space-y-8">
      <p className="flex gap-2 text-sm text-muted-foreground">
        <Info className="mt-0.5 size-4 shrink-0" />
        Home Assistant ist fest eingerichtet und erscheint hier nicht. Änderungen gelten ab dem nächsten Gespräch.
      </p>
      <Button variant="outline" className="h-11 w-full" asChild>
        <a href="#test">Test und Messung</a>
      </Button>
      <Button variant="outline" className="h-11 w-full" onClick={logout}>
        Abmelden
      </Button>
    </div>
  );
}
