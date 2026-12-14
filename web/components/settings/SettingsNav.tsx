import { ChevronRight } from "lucide-react";
import type { Section } from "@/lib/route";
import { favoritesSummary, type SettingsData } from "@/lib/settings";
import { ringSummary } from "@/lib/sounds";
import { cn } from "@/lib/utils";

export const SECTION_LABELS: Record<Section, string> = {
  assistent: "Assistent",
  server: "MCP-Server",
  live: "Sprache und Live",
  geraete: "Geräte",
  radio: "Radio",
  toene: "Klingeltöne",
  system: "System",
};

const summary = (section: Section, data: SettingsData | null): string | null | undefined => {
  switch (section) {
    case "assistent":
      return "Systemprompt";
    case "server":
      return data && `${data.servers.length} Server, ${data.servers.filter((s) => s.enabled).length} aktiv`;
    case "live":
      return "Modell, Zeiten, Begrüßung";
    case "geraete":
      return data && `${data.devices.length} ${data.devices.length === 1 ? "Gerät" : "Geräte"}`;
    case "radio":
      return data && favoritesSummary(data.radioFavorites.length);
    case "toene":
      return data && ringSummary(data.ringTones, data.ringSounds);
    case "system":
      return "Test und Messung, Abmelden";
  }
};

/** iPhone: Bereichsliste mit Zusammenfassung; Desktop: schmale Navigation links. */
export function SettingsNav({ current, data }: { current: Section; data: SettingsData | null }) {
  return (
    <nav aria-label="Bereiche" className="space-y-2 lg:space-y-1">
      {(Object.keys(SECTION_LABELS) as Section[]).map((section) => (
        <a
          key={section}
          href={`#settings/${section}`}
          aria-current={section === current ? "page" : undefined}
          className={cn(
            "flex min-h-14 items-center gap-3 rounded-lg border bg-secondary px-4 py-2",
            "lg:min-h-11 lg:border-transparent lg:bg-transparent lg:px-3 lg:hover:bg-secondary",
            "lg:aria-[current=page]:border-input lg:aria-[current=page]:bg-secondary",
          )}
        >
          <span className="min-w-0 flex-1">
            <span className="block font-medium">{SECTION_LABELS[section]}</span>
            <span className="block truncate text-sm text-muted-foreground lg:hidden">{summary(section, data)}</span>
          </span>
          <ChevronRight className="size-5 shrink-0 text-muted-foreground lg:hidden" />
        </a>
      ))}
    </nav>
  );
}
