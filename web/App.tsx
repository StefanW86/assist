import { useEffect, useState } from "react";
import { LoginScreen } from "@/components/LoginScreen";
import { SettingsScreen } from "@/components/settings/SettingsScreen";
import { TestScreen } from "@/components/test/TestScreen";
import { TimerScreen } from "@/components/timer/TimerScreen";
import { VoiceScreen } from "@/components/VoiceScreen";
import { me } from "@/lib/api";
import { useRoute } from "@/lib/route";

export function App() {
  const [authed, setAuthed] = useState<boolean | null>(null);
  const route = useRoute();
  useEffect(() => {
    me().then(setAuthed, () => setAuthed(false));
  }, []);
  if (authed === null) return null;
  if (!authed) return <LoginScreen onLogin={() => setAuthed(true)} />;
  // VoiceScreen bleibt gemountet, damit ein laufendes Gespräch die Einstellungen überdauert
  return (
    <>
      <div className="h-full" hidden={route.view !== "voice"}>
        <VoiceScreen onUnauthorized={() => setAuthed(false)} />
      </div>
      {route.view === "timer" && <TimerScreen onUnauthorized={() => setAuthed(false)} />}
      {route.view === "test" && <TestScreen onUnauthorized={() => setAuthed(false)} />}
      {(route.view === "settings" || route.view === "server") && <SettingsScreen route={route} onUnauthorized={() => setAuthed(false)} />}
    </>
  );
}
