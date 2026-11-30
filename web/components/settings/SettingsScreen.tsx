import { ChevronLeft, Info } from "lucide-react";
import { useEffect, useState } from "react";
import { PromptForm } from "@/components/settings/PromptForm";
import { ServerList } from "@/components/settings/ServerList";
import { Button } from "@/components/ui/button";
import { postJson, UnauthorizedError } from "@/lib/api";
import type { Route } from "@/lib/route";
import { loadSettings, type ServerView, setServerEnabled } from "@/lib/settings";
import { cn } from "@/lib/utils";

const backToVoice = () => (location.hash = "");

export function SettingsScreen({ route, onUnauthorized }: { route: Exclude<Route, { view: "voice" }>; onUnauthorized: () => void }) {
  const [data, setData] = useState<{ prompt: string; servers: ServerView[] } | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);

  const fail = (e: unknown) => (e instanceof UnauthorizedError ? onUnauthorized() : undefined);

  useEffect(() => {
    loadSettings().then(setData, (e) => {
      setLoadFailed(true);
      fail(e);
    });
  }, []);

  const patch = (id: number, enabled: boolean) =>
    setData((d) => d && { ...d, servers: d.servers.map((s) => (s.id === id ? { ...s, enabled } : s)) });

  async function toggle(server: ServerView, enabled: boolean) {
    setSaveFailed(false);
    patch(server.id, enabled);
    try {
      await setServerEnabled(server, enabled);
    } catch (e) {
      patch(server.id, server.enabled);
      setSaveFailed(true);
      fail(e);
    }
  }

  async function logout() {
    await postJson("/api/logout", {}).catch(() => {});
    backToVoice();
    onUnauthorized();
  }

  const onServer = route.view === "server";
  return (
    <div className="relative flex h-full flex-col bg-background pt-[env(safe-area-inset-top)]">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b bg-[rgba(5,13,31,.9)] px-2 lg:px-6">
        <Button variant="ghost" size="icon" className="size-11 lg:hidden" aria-label="Zurück zum Gespräch" onClick={backToVoice}>
          <ChevronLeft className="size-6" />
        </Button>
        <h1 className="text-base font-medium">Einstellungen</h1>
        <Button variant="link" className="ml-auto hidden lg:inline-flex" onClick={backToVoice}>
          Zum Gespräch
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto lg:grid lg:grid-cols-[minmax(0,420px)_1fr] lg:gap-8 lg:p-6">
        <div className={cn("space-y-8 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] lg:p-0", onServer && "hidden lg:block")}>
          {loadFailed && (
            <p role="alert" className="text-sm text-[#ff8f9a]">
              Einstellungen konnten nicht geladen werden
            </p>
          )}
          {data && (
            <>
              <PromptForm initial={data.prompt} onUnauthorized={onUnauthorized} />
              <ServerList servers={data.servers} selected={onServer ? route.id : undefined} error={saveFailed} onToggle={toggle} />
              <p className="flex gap-2 text-sm text-muted-foreground">
                <Info className="mt-0.5 size-4 shrink-0" />
                Home Assistant ist fest eingerichtet und erscheint hier nicht. Änderungen gelten ab dem nächsten Gespräch.
              </p>
              <Button variant="outline" className="h-11 w-full" onClick={logout}>
                Abmelden
              </Button>
            </>
          )}
        </div>
        <section className={cn("items-center justify-center rounded-lg border border-dashed p-8 text-muted-foreground", onServer ? "flex" : "hidden lg:flex")}>
          {!onServer && "Server wählen oder hinzufügen"}
        </section>
      </div>
    </div>
  );
}
