import { Plus, Server } from "lucide-react";
import { SectionTitle } from "@/components/settings/SectionTitle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { SAVE_FAILED, type ServerView } from "@/lib/settings";
import { cn } from "@/lib/utils";

const CONFIRM = { never: "nie", writes: "nur schreibende", always: "immer" };
const NEW = "#settings/server/new";

const hostAndPath = (url: string) => {
  const u = new URL(url);
  return u.host + (u.pathname === "/" ? "" : u.pathname);
};

export function ServerList({
  servers,
  selected,
  error,
  onToggle,
}: {
  servers: ServerView[];
  selected?: number | "new";
  error: boolean;
  onToggle: (server: ServerView, enabled: boolean) => void;
}) {
  const add = () => (location.hash = NEW);
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <SectionTitle>MCP-Server</SectionTitle>
        <Button variant="outline" className="h-11" onClick={add}>
          <Plus /> Hinzufügen
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-[#ff8f9a]">
          {SAVE_FAILED}
        </p>
      )}
      {servers.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-input px-6 py-8 text-center">
          <Server className="size-8 text-muted-foreground" />
          <p className="font-medium">Noch keine eigenen Server</p>
          <p className="text-sm text-muted-foreground">Verbinde z. B. MyPantry, damit Assist Einkaufsliste, Vorrat und Rezepte kennt.</p>
          <Button className="h-11" onClick={add}>
            Server hinzufügen
          </Button>
        </div>
      ) : (
        <ul className="space-y-2">
          {servers.map((s) => (
            <li
              key={s.id}
              data-testid={`server-${s.id}`}
              className={cn("relative rounded-lg border bg-secondary", selected === s.id && "border-[#5fb0ff]", !s.enabled && "opacity-60")}
            >
              <a href={`#settings/server/${s.id}`} className="block space-y-2 p-4 pr-20">
                <span className="flex items-center gap-2 font-medium">
                  <span className={cn("size-2 rounded-full", s.enabled ? "bg-[#5fd39a]" : "bg-muted-foreground")} />
                  {s.name}
                </span>
                <span className="block truncate text-sm text-muted-foreground">{hostAndPath(s.url)}</span>
                <span className="flex flex-wrap gap-1.5">
                  <Badge variant="outline">{s.mode === "proxy" ? "Über Assist-Server" : "Direkt über OpenAI"}</Badge>
                  <Badge variant="outline">Bestätigung: {CONFIRM[s.confirm]}</Badge>
                </span>
              </a>
              <Switch
                aria-label={`${s.name} aktiv`}
                className="absolute top-2 right-4"
                checked={s.enabled}
                onCheckedChange={(on) => onToggle(s, on)}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
