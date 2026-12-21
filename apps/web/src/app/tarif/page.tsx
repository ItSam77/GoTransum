import type { Metadata } from "next";
import { FareSummarySection } from "@/components/FareSummarySection";
import { SiteShell } from "@/components/SiteShell";

export const metadata: Metadata = {
  title: "Ringkasan Tarif & Moda — GoTransum",
  description:
    "Daftar tarif resmi transportasi umum Jabodetabek dan aturan Tarif Integrasi JakLingko (Kepgub DKI No. 733/2022).",
};

export default function TarifPage() {
  return (
    <SiteShell>
      <FareSummarySection />
    </SiteShell>
  );
}
