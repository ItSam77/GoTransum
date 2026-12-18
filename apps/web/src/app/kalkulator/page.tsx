import type { Metadata } from "next";
import { FareCalculator } from "@/components/FareCalculator";
import { SiteShell } from "@/components/SiteShell";

export const metadata: Metadata = {
  title: "Kalkulator Tarif — GoTransit",
  description:
    "Simulasi tarif perjalanan halte ke halte dan perbandingan Kartu Reguler, Tarif Integrasi, dan Kartu JakLingko.",
};

export default function KalkulatorPage() {
  return (
    <SiteShell>
      <FareCalculator />
    </SiteShell>
  );
}
