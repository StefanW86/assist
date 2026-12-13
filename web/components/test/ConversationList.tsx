import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { SectionTitle } from "@/components/settings/SectionTitle";
import { Badge } from "@/components/ui/badge";
import { dateTime, dollars, endReasonText, ms, type TestConversation } from "@/lib/test";
import { cn } from "@/lib/utils";

function Rounds({ rounds }: { rounds: TestConversation["rounds"] }) {
  return (
    <ul className="space-y-3 border-t px-4 py-3 text-sm">
      {rounds.map((r, i) => (
        <li key={i} className="space-y-1 break-words">
          <p>
            <span className="text-muted-foreground">Nutzer</span>
            <br />
            <span>{r.user}</span>
          </p>
          <p>
            <span className="text-muted-foreground">Assistent</span>
            <br />
            <span>{r.assistant}</span>
          </p>
          <p className="text-muted-foreground">
            Erster Ton {r.firstAudioMs === null ? "–" : ms(r.firstAudioMs)}
            {r.tools.map((t) => ` · ${t.name} ${ms(t.ms)}`)}
          </p>
        </li>
      ))}
    </ul>
  );
}

function Row({ c }: { c: TestConversation }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="rounded-lg border bg-secondary">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-11 w-full cursor-pointer items-center gap-2 p-4 text-left text-sm"
      >
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-muted-foreground">{dateTime(c.startedAt)}</span>
          <Badge variant="outline" className="max-w-full truncate">
            {c.source === "device" ? `Gerät ${c.deviceName}` : "Browser"}
          </Badge>
          <span>{c.billedSeconds ?? "–"} s</span>
          <span>{dollars(c.usd)}</span>
          <span>{endReasonText(c.endReason)}</span>
        </span>
        <ChevronDown className={cn("size-4 shrink-0 transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open && <Rounds rounds={c.rounds} />}
    </li>
  );
}

export function ConversationList({ conversations }: { conversations: TestConversation[] }) {
  return (
    <section className="space-y-3">
      <SectionTitle>Gespräche</SectionTitle>
      {conversations.length === 0 ? (
        <p className="rounded-lg border border-dashed border-input px-6 py-8 text-center text-muted-foreground">Noch keine Gespräche</p>
      ) : (
        <ul className="space-y-2">
          {conversations.map((c) => (
            <Row key={c.id} c={c} />
          ))}
        </ul>
      )}
    </section>
  );
}
