import { SectionTitle } from "@/components/settings/SectionTitle";

export const EmptySection = ({ title, text }: { title: string; text: string }) => (
  <section className="space-y-3">
    <SectionTitle>{title}</SectionTitle>
    <p className="rounded-lg border border-dashed border-input px-6 py-8 text-center text-muted-foreground">{text}</p>
  </section>
);
