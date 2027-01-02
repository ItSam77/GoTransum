import type { Metadata } from "next";
import { FareSummarySection } from "@/components/FareSummarySection";
import { SiteShell } from "@/components/SiteShell";

export const metadata: Metadata = {
  title: "Tarif & Panduan Kartu — GoTransum",
  description:
    "Daftar tarif resmi transportasi umum Jabodetabek (Pergub DKI No. 31/2026) serta panduan kartu uang elektronik, KMT, QRIS Tap NFC, dan Aplikasi JakLingko.",
};

export default function TarifPage() {
  return (
    <SiteShell>
      <FareSummarySection />
    </SiteShell>
  );
}
