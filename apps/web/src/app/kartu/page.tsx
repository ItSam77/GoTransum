import type { Metadata } from "next";
import { CardGuideSection } from "@/components/CardGuideSection";
import { SiteShell } from "@/components/SiteShell";

export const metadata: Metadata = {
  title: "Panduan Kartu & Pembayaran — GoTransum",
  description:
    "Daftar kartu uang elektronik, KMT, QRIS Tap NFC, dan Aplikasi JakLingko yang didukung di KRL, MRT, LRT, dan TransJakarta.",
};

export default function KartuPage() {
  return (
    <SiteShell>
      <CardGuideSection />
    </SiteShell>
  );
}
