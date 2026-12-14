import { ChevronLeft } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { DeviceList } from "@/components/settings/DeviceList";
import { LiveForm } from "@/components/settings/LiveForm";
import { ServerForm } from "@/components/settings/ServerForm";
import { PromptForm } from "@/components/settings/PromptForm";
import { RadioFavorites } from "@/components/settings/RadioFavorites";
import { RingSounds } from "@/components/settings/RingSounds";
import { ServerList } from "@/components/settings/ServerList";
import { SECTION_LABELS, SettingsNav } from "@/components/settings/SettingsNav";
import { SystemSection } from "@/components/settings/SystemSection";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { UnauthorizedError } from "@/lib/api";
import type { Route, Section } from "@/lib/route";
import { deleteServer, loadSettings, type ServerView, type SettingsData, setServerEnabled } from "@/lib/settings";
import { cn } from "@/lib/utils";

const backToVoice = () => (location.hash = "");

export function SettingsScreen({ route, onUnauthorized }: { route: Extract<Route, { view: "settings" | "server" }>; onUnauthorized: () => void }) {
  const [data, setData] = useState<SettingsData | null>(null);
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

  const desktop = () => matchMedia("(min-width: 1024px)").matches;

  function saved(server: ServerView, wasNew: boolean) {
    setData((d) => d && { ...d, servers: wasNew ? [...d.servers, server] : d.servers.map((s) => (s.id === server.id ? server : s)) });
    if (!desktop()) location.hash = "#settings/server";
    else if (wasNew) location.replace(`#settings/server/${server.id}`);
  }

  async function remove(server: ServerView) {
    try {
      await deleteServer(server.id);
    } catch (e) {
      setSaveFailed(true);
      return fail(e);
    }
    setData((d) => d && { ...d, servers: d.servers.filter((s) => s.id !== server.id) });
    location.hash = "#settings/server";
  }

  const onServer = route.view === "server";
  const section = onServer ? "server" : route.section;
  const editing = route.view === "server" && route.id !== "new" ? data?.servers.find((s) => s.id === route.id) : undefined;
  const unknown = !!data && route.view === "server" && route.id !== "new" && !editing;
  useEffect(() => {
    if (unknown) location.replace("#settings/server");
  }, [unknown]);

  const back = onServer ? () => (location.hash = "#settings/server") : section ? () => (location.hash = "#settings") : backToVoice;
  const mobileTitle = onServer ? (editing ? editing.name : "Neuer Server") : section && SECTION_LABELS[section];

  const sections = data && {
    assistent: <PromptForm initial={data.prompt} onUnauthorized={onUnauthorized} />,
    server: (
      <div className="lg:grid lg:grid-cols-[minmax(0,420px)_1fr] lg:gap-8">
        <div className={cn(onServer && "hidden lg:block")}>
          <ServerList servers={data.servers} selected={onServer ? route.id : undefined} error={saveFailed} onToggle={toggle} />
        </div>
        <section
          className={cn(
            "text-muted-foreground",
            onServer ? "flex items-start justify-start lg:rounded-lg lg:border lg:p-6" : "hidden items-center justify-center rounded-lg border border-dashed p-8 lg:flex",
          )}
        >
          {!onServer && "Server wählen oder hinzufügen"}
          {(route.view === "server" && route.id === "new") || editing ? (
            <ServerForm key={onServer ? route.id : undefined} server={editing} onSaved={saved} onToggle={toggle} onDelete={remove} onUnauthorized={onUnauthorized} />
          ) : null}
        </section>
      </div>
    ),
    live: <LiveForm initial={data.live} onUnauthorized={onUnauthorized} />,
    geraete: <DeviceList initial={data.devices} endpoint={data.deviceEndpoint} onUnauthorized={onUnauthorized} />,
    radio: <RadioFavorites initial={data.radioFavorites} onUnauthorized={onUnauthorized} />,
    toene: <RingSounds initial={data.ringSounds} tones={data.ringTones} onChange={(ringSounds, ringTones) => setData((d) => d && { ...d, ringSounds, ringTones })} onUnauthorized={onUnauthorized} />,
    system: <SystemSection onUnauthorized={onUnauthorized} />,
  } satisfies Record<Section, ReactNode>;

  return (
    <div className="relative flex h-full flex-col bg-background pt-[env(safe-area-inset-top)]">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b bg-[rgba(5,13,31,.9)] px-2 lg:px-6">
        <Button variant="ghost" size="icon" className="size-11 lg:hidden" aria-label={onServer ? "Zurück zur Liste" : section ? "Zurück zu den Einstellungen" : "Zurück zum Gespräch"} onClick={back}>
          <ChevronLeft className="size-6" />
        </Button>
        <h1 className="text-base font-medium">
          <span className={cn(section && "hidden lg:inline")}>Einstellungen</span>
          {mobileTitle && <span className="lg:hidden">{mobileTitle}</span>}
        </h1>
        {editing && (
          <Switch aria-label="Aktiv" className="ml-auto mr-2 lg:hidden" checked={editing.enabled} onCheckedChange={(on) => toggle(editing, on)} />
        )}
        <Button variant="link" className="ml-auto hidden lg:inline-flex" onClick={backToVoice}>
          Zum Gespräch
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 pb-[max(1rem,env(safe-area-inset-bottom))] lg:grid lg:grid-cols-[220px_minmax(0,1fr)] lg:content-start lg:gap-8 lg:p-6">
        <div className={cn("space-y-4", section && "hidden lg:block")}>
          {loadFailed && (
            <p role="alert" className="text-sm text-[#ff8f9a]">
              Einstellungen konnten nicht geladen werden
            </p>
          )}
          <SettingsNav current={section ?? "assistent"} data={data} />
        </div>
        <div className={cn(!section && "hidden lg:block", section !== "server" && "lg:max-w-[640px]")}>{sections?.[section ?? "assistent"]}</div>
      </div>
    </div>
  );
}
