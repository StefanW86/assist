import { Trash2 } from "lucide-react";
import { EmptySection } from "@/components/settings/EmptySection";
import { SectionTitle } from "@/components/settings/SectionTitle";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  alarmText,
  type Entry,
  formatRemaining,
  remainingS,
  stateText,
} from "@/lib/schedule";

type Props = {
  entries: Entry[];
  offset: number;
  nowMs: number;
  onEdit: (e: Entry) => void;
  onDelete: (e: Entry) => void;
  onToggle: (e: Entry, enabled: boolean) => void;
};

const label = (e: Entry) => e.name || (e.kind === "timer" ? "Timer" : "Wecker");

function Row({
  e,
  offset,
  nowMs,
  onEdit,
  onDelete,
  onToggle,
}: Props & { e: Entry }) {
  const done = e.state === "rang" || e.state === "missed";
  const serverNow = nowMs + offset;
  const detail = done
    ? stateText(e, serverNow)
    : e.kind === "alarm"
      ? alarmText(e, serverNow)
      : "";
  return (
    <li
      className={`relative flex items-center gap-3 rounded-lg border bg-secondary p-4 ${done ? "" : "hover:border-primary"}`}
    >
      <div className="min-w-0 flex-1">
        {done ? (
          <span className="font-medium">{label(e)}</span>
        ) : (
          <button
            type="button"
            className="font-medium after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:ring-[3px] focus-visible:after:ring-ring/50 cursor-pointer"
            onClick={() => onEdit(e)}
          >
            {label(e)}
          </button>
        )}
        <p className="truncate text-sm text-muted-foreground">
          {e.deviceName}
          {detail && ` · ${detail}`}
        </p>
      </div>
      <div className="text-xl tabular-nums">
        {e.kind === "alarm"
          ? e.time
          : e.state === "running" && e.dueAt
            ? formatRemaining(remainingS(e.dueAt, offset, nowMs))
            : ""}
      </div>
      {e.kind === "alarm" && e.weekdays.length > 0 && (
        <Switch
          className="relative"
          aria-label={`${label(e)} aktiv`}
          checked={e.enabled}
          onCheckedChange={(on) => onToggle(e, on)}
        />
      )}
      <Button
        variant="ghost"
        size="icon"
        className="relative size-11"
        aria-label={`${label(e)} löschen`}
        onClick={() => onDelete(e)}
      >
        <Trash2 className="size-5" />
      </Button>
    </li>
  );
}

function Section({
  title,
  kind,
  empty,
  ...props
}: Props & { title: string; kind: Entry["kind"]; empty: [string, string] }) {
  const entries = props.entries.filter((e) => e.kind === kind);
  if (!entries.length)
    return <EmptySection title={title} text={`${empty[0]} – ${empty[1]}`} />;
  return (
    <section className="space-y-3">
      <SectionTitle>{title}</SectionTitle>
      <ul className="space-y-2">
        {entries.map((e) => (
          <Row key={e.id} e={e} {...props} />
        ))}
      </ul>
    </section>
  );
}

export const EntryList = (props: Props) => (
  <div className="space-y-8">
    <Section
      {...props}
      title="Timer"
      kind="timer"
      empty={[
        "Keine Timer",
        "Sag „Timer 10 Minuten“ am Gerät oder lege oben einen an.",
      ]}
    />
    <Section
      {...props}
      title="Wecker"
      kind="alarm"
      empty={[
        "Keine Wecker",
        "Sag „Weck mich morgen um halb sieben“ oder lege oben einen an.",
      ]}
    />
  </div>
);
