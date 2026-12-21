import type { Metadata } from "next";
import { NewsSection } from "@/components/NewsSection";
import { SiteShell } from "@/components/SiteShell";

export const metadata: Metadata = {
  title: "Berita & Info Transit — GoTransum",
  description:
    "Pembaruan operasional layanan KRL, MRT Jakarta, LRT, TransJakarta, dan panduan tarif integrasi Jabodetabek.",
};

export default function BeritaPage() {
  return (
    <SiteShell>
      <NewsSection />
    </SiteShell>
  );
}
