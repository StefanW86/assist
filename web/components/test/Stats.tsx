import { SectionTitle } from "@/components/settings/SectionTitle";
import { dollars, minutes, ms, type TestData, type Timing, type Usage } from "@/lib/test";

const timing = (t: Timing) => (t.mean === null || t.p95 === null ? "–" : `Ø ${ms(t.mean)} · 95 % ${ms(t.p95)}`);
const usage = (u: Usage) => `${minutes(u.seconds)} · ${dollars(u.usd)}`;

function Row({ label, value, testId }: { label: string; value: string; testId?: string }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-4 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd data-testid={testId}>{value}</dd>
    </div>
  );
}

export function Stats({ stats }: { stats: TestData["stats"] }) {
  return (
    <>
      <section className="space-y-3">
        <SectionTitle>Antwortzeiten (letzte 20 Runden)</SectionTitle>
        <dl className="space-y-1 rounded-lg border bg-secondary p-4">
          <Row label="Sitzungsaufbau" value={timing(stats.setupMs)} testId="stat-setup" />
          <Row label="Erster Ton" value={timing(stats.firstAudioMs)} testId="stat-first-audio" />
        </dl>
        <p className="text-sm text-muted-foreground">Erster Ton ist eine Schätzung</p>
      </section>
      <section className="space-y-3">
        <SectionTitle>Kosten</SectionTitle>
        <dl className="space-y-1 rounded-lg border bg-secondary p-4">
          <Row label="Heute" value={usage(stats.today)} />
          <Row label="30 Tage" value={usage(stats.days30)} />
        </dl>
        <p className="text-sm text-muted-foreground">geschätzt</p>
      </section>
    </>
  );
}
