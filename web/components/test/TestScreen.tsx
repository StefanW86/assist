import { ChevronLeft, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { ConversationList } from "@/components/test/ConversationList";
import { DeviceStatus } from "@/components/test/DeviceStatus";
import { Stats } from "@/components/test/Stats";
import { Button } from "@/components/ui/button";
import { UnauthorizedError } from "@/lib/api";
import { loadTest, type TestData } from "@/lib/test";

export function TestScreen({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [data, setData] = useState<TestData | null>(null);
  const [failed, setFailed] = useState(false);

  const load = () =>
    loadTest().then(
      (d) => {
        setData(d);
        setFailed(false);
      },
      (e) => (e instanceof UnauthorizedError ? onUnauthorized() : setFailed(true)),
    );
  useEffect(() => void load(), []);

  const overLimit = data?.conversations.filter((c) => c.overLimit).length ?? 0;
  return (
    <div className="relative flex h-full flex-col bg-background pt-[env(safe-area-inset-top)]">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b bg-[rgba(5,13,31,.9)] px-2 lg:px-6">
        <Button variant="ghost" size="icon" className="size-11" aria-label="Zurück zu den Einstellungen" onClick={() => (location.hash = "#settings")}>
          <ChevronLeft className="size-6" />
        </Button>
        <h1 className="text-base font-medium">Test und Messung</h1>
        <Button variant="outline" className="ml-auto h-11" onClick={load}>
          Aktualisieren
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-8 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] lg:p-6">
          {failed && (
            <p role="alert" className="text-sm text-[#ff8f9a]">
              Laden fehlgeschlagen
            </p>
          )}
          {data && (
            <>
              {overLimit > 0 && (
                <p className="flex items-center gap-1.5 rounded-full border border-[rgba(255,180,90,.45)] bg-[rgba(60,35,5,.55)] px-3 py-1 text-[13px] text-[#ffcf8f]">
                  <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
                  {overLimit === 1 ? "1 Sitzung lief über die Obergrenze" : `${overLimit} Sitzungen liefen über die Obergrenze`}
                </p>
              )}
              <DeviceStatus devices={data.devices} />
              <Stats stats={data.stats} />
              <ConversationList conversations={data.conversations} />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
