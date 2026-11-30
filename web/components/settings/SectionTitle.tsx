import type { ReactNode } from "react";

export const SectionTitle = ({ children }: { children: ReactNode }) => (
  <h2 className="text-xs tracking-[0.3em] text-muted-foreground uppercase">{children}</h2>
);
