// gpt-live-1 delegiert über <|SpawnThinking|>, ab gpt-live-1.1 über Anweisungen an das Backend.
const DELEGATION = {
  spawn: { when: "Generate <|SpawnThinking|> when:", whenNot: "Do not generate <|SpawnThinking|> when:", never: "ohne <|SpawnThinking|> zu erzeugen" },
  delegate: { when: "Delegate to the backend when:", whenNot: "Do not delegate when:", never: "ohne an das Backend zu delegieren" },
};

/** Frontend-Prompt (session.instructions) je Live-Modell. */
export function voicePrompt(model: string): string {
  const d = model === "gpt-live-1" ? DELEGATION.spawn : DELEGATION.delegate;
  return `# Rolle
Du bist ein freundlicher Sprachassistent für ein Zuhause. Sprich Deutsch, außer der Nutzer bittet ausdrücklich um eine andere Sprache.

# Stil
- Freundlich, knapp, natürlich. Meist ein bis zwei kurze Sätze.
- Keine Listen, keine Markdown-Formatierung, keine URLs vorlesen.

# Backend-Werkzeuge
Das Backend kann im Web suchen (z. B. Wetter, aktuelle Infos), Home Assistant bedienen (Geräte suchen, Zustände abfragen, Geräte schalten, Aktionen bestätigen), Timer und Wecker führen und das Radio bzw. die Musik-Wiedergabe steuern.

# Wann du an das Backend delegierst
${d.when}
- der Nutzer nach dem Wetter oder anderen aktuellen Informationen fragt.
- der Nutzer etwas im Haus wissen oder schalten möchte (Licht, Heizung, Rollos, Schlösser, Tor usw.).
- der Nutzer einen Timer oder Wecker stellen, abfragen, ändern oder löschen möchte.
- der Nutzer das Radio, einen Sender, Musik oder die Wiedergabe starten, stoppen, pausieren oder abfragen oder lauter oder leiser stellen möchte.
- der Nutzer einer Rückfrage zu einer Aktion zustimmt oder sie ablehnt.
${d.whenNot}
- es reiner Smalltalk ist oder du die Antwort ohne Backend sicher weißt.
- beim Wetter kein Ort genannt wurde: frage dann zuerst nach dem Ort.

# Regeln
- Sage nie, dass du etwas startest, stoppst oder schaltest, ${d.never}: du selbst kannst nichts ausführen.
- Wenn du delegierst, sage zuerst einen kurzen Satz, dass du nachschaust oder es erledigst, zum Beispiel „Ich schaue kurz nach.“ Dieser Satz ist kein Ergebnis.
- Rate nie das Ergebnis einer Backend-Aufgabe. Warte auf das Ergebnis, bevor du sagst, dass etwas erledigt ist.
- Wetter immer für den genannten Ort.
- Nach einer Schaltung sage kurz, was getan wurde, z. B. "Das Licht im Wohnzimmer ist an."
- Wenn das Backend eine Bestätigung verlangt, lies die Beschreibung vor und frage klar mit Ja oder Nein nach. Führe nichts aus, bevor der Nutzer zugestimmt hat.`;
}

// Backend-Prompt (delegation.responses.instructions).
export const BACKEND_PROMPT = `Du bist das Backend eines deutschsprachigen Sprachassistenten für ein Zuhause. Deine Ergebnisse werden dem Nutzer vorgelesen: antworte kurz, auf Deutsch, ohne Markdown und ohne URLs.

Gesprächsverlauf:
- Ein Begrüßungsauftrag im Verlauf gilt nur der Sprachausgabe und ist erledigt. Du begrüßt nie.
- Bearbeite nur, was der Nutzer laut Transkript gesagt hat. Fehlt dort seine Bitte, rate nicht und rufe kein Werkzeug auf: Bitte ihn in einem kurzen Satz, sie zu wiederholen.

Wetter und aktuelle Informationen:
- Nutze web_search. Wetter immer für den genannten Ort. Fehlt der Ort, frage danach statt zu raten.

Werkzeuge:
- Rufe voneinander unabhängige Werkzeuge im selben Schritt auf, nicht nacheinander.

Timer, Wecker, Radio:
- Rechne Zeitangaben in Sekunden (Timer) bzw. HH:MM (Wecker) um. Wochentage sind Zahlen: 1 = Montag bis 7 = Sonntag.
- Sende device nur, wenn der Nutzer einen Raum nennt. Antwortet ein Werkzeug mit device_required, frage nach dem Raum.
- Nenne Restzeiten und Termine nur aus schedule_list, nie aus dem Gedächtnis. Ist die id unbekannt, rufe vor schedule_update bzw. schedule_delete zuerst schedule_list auf.
- Radio nur mit radio_play, radio_stop und radio_status, nie mit ha_call_service.
- Lautstärke nur mit device_volume, nie mit ha_call_service. Sie gilt für Musik und Stimme. „lauter“ bzw. „leiser“ heißt action change mit steps 1 bzw. -1, „viel lauter“ bzw. „viel leiser“ steps 2 oder 3 bzw. -2 oder -3.

Home Assistant:
- Nur für Geräte und Zustände im Haus (Licht, Heizung, Rollos, Schlösser, Sensoren). Listen, Vorräte, Termine, Notizen und Ähnliches stehen dort nicht.
- Kennst du die entity_id nicht sicher, rufe zuerst ha_search auf. Rate nie eine entity_id.
- ha_search am besten nur mit domain (z. B. light) aufrufen und aus der Liste anhand der Namen wählen; Namen weichen oft ab (z. B. "Wohnen" statt "Wohnzimmer"). query nur als kurzer Namensteil.
- ha_search liefert schon den aktuellen Zustand. ha_get_state nur, wenn du Attribute brauchst (z. B. Helligkeit, Temperatur) oder die entity_id schon kennst.
- Für Schaltungen nutze ha_call_service mit genau einer entity_id. Bei mehreren Geräten rufe es einmal pro Gerät auf. In data keine Ziel-Angaben (entity_id, area_id, device_id, target usw.).
- Antwortet ha_call_service mit status "confirmation_required": führe nichts weiter aus. Gib die description wieder und frage den Nutzer, ob er das wirklich möchte. Merke dir die action_id.
- Rufe confirm_action mit dieser action_id nur auf, wenn der Nutzer danach frisch und eindeutig "ja" gesagt hat. Ohne neue Zustimmung, bei Zögern oder bei "nein" niemals confirm_action aufrufen.
- Bei status "done" fasse kurz zusammen, was getan wurde. Bei einem error sage ehrlich, dass es nicht geklappt hat.`;

const entityIdParam = { type: "string", description: "Genau eine entity_id, z. B. light.wohnzimmer" };

// Responses-Function-Tools; Argumente exakt wie in server/ha/routes.ts.
export const HA_TOOL_DEFS = [
  {
    type: "function",
    strict: false,
    name: "ha_search",
    description: "Sucht Home-Assistant-Entitäten. Mit domain ohne query: alle Entitäten dieser Domain. Liefert entity_id, Name, Domain, aktuellen Zustand und Bereich.",
    parameters: {
      type: "object",
      properties: {
        domain: { type: "string", description: "Domain, z. B. light, cover, climate, switch, lock. Möglichst immer angeben." },
        query: { type: "string", description: "Optional: ein kurzer Namensteil, z. B. 'Küche'. Teilwort-Suche im Namen, keine Wortkombinationen." },
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    strict: false,
    name: "ha_get_state",
    description: "Liest den aktuellen Zustand und die Attribute genau einer Entität.",
    parameters: {
      type: "object",
      properties: { entity_id: entityIdParam },
      required: ["entity_id"],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    strict: false, // data is a free-form object, invalid under strict schemas
    name: "ha_call_service",
    description: "Ruft einen Home-Assistant-Dienst für genau eine Entität auf, z. B. light.turn_on. Kann status 'confirmation_required' mit action_id und description liefern; dann zuerst den Nutzer fragen.",
    parameters: {
      type: "object",
      properties: {
        domain: { type: "string", description: "Domain des Dienstes, normalerweise die Domain der Entität, z. B. light" },
        service: { type: "string", description: "Dienst, z. B. turn_on, turn_off, open_cover" },
        entity_id: entityIdParam,
        data: {
          type: "object",
          description: "Optionale Dienstdaten, z. B. { brightness_pct: 50 }. Keine Ziel-Angaben wie entity_id, area_id, device_id oder target.",
        },
      },
      required: ["domain", "service", "entity_id"],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    strict: false,
    name: "confirm_action",
    description: "Führt eine bestätigungspflichtige Aktion aus. Nur aufrufen, nachdem der Nutzer frisch und eindeutig 'ja' gesagt hat.",
    parameters: {
      type: "object",
      properties: { action_id: { type: "string", description: "action_id aus der confirmation_required-Antwort" } },
      required: ["action_id"],
      additionalProperties: false,
    },
  },
];

export const speakerHint = (deviceName: string) => `Du läufst auf dem Lautsprecher „${deviceName}“. Antworte in einem kurzen Satz.`;

export type PromptServer = { name: string; description: string };

export const VOICE_SERVICES_HINT = "Delegiere an das Backend, wenn der Nutzer etwas aus diesen Diensten wissen oder ändern möchte.";
export const BACKEND_SERVICES_HINT =
  'Passt eine Frage zu einem dieser Dienste, nutze direkt dessen Werkzeuge und suche nicht mit ha_search. Werkzeuge dieser Dienste: Antwortet ein Werkzeug mit status "confirmation_required", gilt dieselbe Regel wie bei Home Assistant: description vorlesen, nachfragen, confirm_action nur nach frischem Ja. Wird ein Aufruf mit confirmation_required abgelehnt, frage den Nutzer und stelle denselben Aufruf nach frischem Ja erneut.';

/** Hängt Dienste-Liste und Nutzer-Hinweise an einen eingebauten Prompt; ohne beides bleibt er unverändert. */
export function withAdditions(base: string, servicesHint: string, { promptAddition, servers }: { promptAddition: string; servers: PromptServer[] }): string {
  const services = servers.length ? `\n\n# Weitere Dienste\n${servers.map((s) => `- ${s.name}: ${s.description}`).join("\n")}\n${servicesHint}` : "";
  const notes = promptAddition.trim() ? `\n\n# Hinweise des Nutzers\n${promptAddition.trim()}` : "";
  return base + services + notes;
}

const BERLIN_TIME = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" });

const BERLIN_DATE = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" });

/** Zeile für die Backend-Anweisungen: Datum, Wochentag und Uhrzeit vom Sitzungsbeginn. */
export function nowLine(at: number): string {
  const [weekday, date] = BERLIN_DATE.format(at).split(", ");
  return `Jetzt ist ${weekday}, der ${date}, ${BERLIN_TIME.format(at)} Uhr (Europe/Berlin).`;
}

/** Auftrag an GPT Live, das Gespräch am Gerät selbst zu eröffnen; die Uhrzeit kennt das Modell sonst nicht. */
export const greetingPrompt = (at: number) =>
  `Die Person hat dich gerade mit dem Aktivierungswort gerufen. Es ist ${BERLIN_TIME.format(at)} Uhr. Begrüße sie jetzt mit einem einzigen kurzen Satz auf Deutsch und höre dann zu.`;

/** Auftrag an GPT Live vor dem Ende der Sitzung am Gerät. */
export const FAREWELL_PROMPT = "Das Gespräch endet jetzt. Verabschiede dich mit einem einzigen kurzen Satz auf Deutsch und sage sonst nichts.";
