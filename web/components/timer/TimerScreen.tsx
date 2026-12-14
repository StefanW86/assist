import { ChevronLeft, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { EntryDialog } from "@/components/timer/EntryDialog";
import { EntryList } from "@/components/timer/EntryList";
import { RadioPanel } from "@/components/timer/RadioPanel";
import { Button } from "@/components/ui/button";
import { UnauthorizedError } from "@/lib/api";
import { RELOAD_MS } from "@/lib/radio";
import {
  deleteEntry,
  type Entry,
  loadSchedule,
  type ScheduleData,
  serverOffset,
  updateEntry,
  entryToForm,
} from "@/lib/schedule";

export function TimerScreen({
  onUnauthorized,
}: {
  onUnauthorized: () => void;
}) {
  const [data, setData] = useState<{
    value: ScheduleData;
    offset: number;
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const [nowMs, setNowMs] = useState(Date.now());
  const [dialog, setDialog] = useState<{ entry?: Entry } | null>(null);
  const alive = useRef(true);

  const fail = (e: unknown) =>
    e instanceof UnauthorizedError ? onUnauthorized() : setFailed(true);
  const load = () =>
    loadSchedule().then((value) => {
      if (!alive.current) return;
      setData({ value, offset: serverOffset(value.now, Date.now()) });
      setFailed(false);
    }, fail);
  const act = (p: Promise<unknown>) => p.then(load, fail);

  useEffect(() => {
    alive.current = true;
    void load();
    const reload = setInterval(load, RELOAD_MS);
    const tick = setInterval(() => setNowMs(Date.now()), 1000);
    return () => {
      alive.current = false;
      clearInterval(reload);
      clearInterval(tick);
    };
  }, []);

  const devices = data?.value.devices ?? [];
  return (
    <div className="relative flex h-full flex-col bg-background pt-[env(safe-area-inset-top)]">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b bg-[rgba(5,13,31,.9)] px-2 lg:px-6">
        <Button
          variant="ghost"
          size="icon"
          className="size-11"
          aria-label="Zum Gespräch"
          onClick={() => (location.hash = "")}
        >
          <ChevronLeft className="size-6" />
        </Button>
        <h1 className="text-base font-medium">Timer, Wecker, Radio</h1>
      </header>
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
        <div className="mx-auto grid max-w-6xl gap-8 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] lg:grid-cols-2 lg:p-6">
          <div className="min-w-0 space-y-6">
            {failed && (
              <p role="alert" className="text-sm text-[#ff8f9a]">
                Laden fehlgeschlagen
              </p>
            )}
            {data && (
              <>
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    className="h-11"
                    disabled={!devices.length}
                    onClick={() => setDialog({})}
                  >
                    <Plus className="size-5" aria-hidden />
                    Timer oder Wecker
                  </Button>
                  {!devices.length && (
                    <a
                      href="#settings/geraete"
                      className="text-sm text-[#7fb6ff] underline"
                    >
                      Kein Gerät eingerichtet – Gerät hinzufügen
                    </a>
                  )}
                </div>
                <EntryList
                  entries={data.value.entries}
                  offset={data.offset}
                  nowMs={nowMs}
                  onEdit={(entry) => setDialog({ entry })}
                  onDelete={(e) => act(deleteEntry(e.id))}
                  onToggle={(e, enabled) =>
                    act(updateEntry(e.id, entryToForm(e), enabled))
                  }
                />
              </>
            )}
          </div>
          <RadioPanel onUnauthorized={onUnauthorized} />
        </div>
      </div>
      {dialog && (
        <EntryDialog
          entry={dialog.entry}
          devices={devices}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            void load();
          }}
          onUnauthorized={onUnauthorized}
        />
      )}
    </div>
  );
}
