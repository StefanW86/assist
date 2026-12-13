import { SectionTitle } from "@/components/settings/SectionTitle";
import { Badge } from "@/components/ui/badge";
import { clock, type TestData } from "@/lib/test";

export function DeviceStatus({ devices }: { devices: TestData["devices"] }) {
  return (
    <section className="space-y-3">
      <SectionTitle>Geräte</SectionTitle>
      <ul className="space-y-2">
        {devices.map((d) => (
          <li key={d.id} data-testid={`device-${d.id}`} className="space-y-1 rounded-lg border bg-secondary p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate font-medium">{d.name}</span>
              <Badge variant={d.connectedSince ? "default" : "outline"}>{d.connectedSince ? `verbunden seit ${clock(d.connectedSince)}` : "getrennt"}</Badge>
            </div>
            <p className="text-sm text-muted-foreground">
              letzte Aktivierung {d.lastWakeAt ? clock(d.lastWakeAt) : "–"} · Sitzung offen: {d.sessionOpen ? "ja" : "nein"}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
