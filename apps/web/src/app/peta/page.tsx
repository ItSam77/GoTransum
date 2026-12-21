import React, { Suspense } from "react";
import type { Metadata } from "next";
import { TransitWorkspace } from "@/components/TransitWorkspace";

export const metadata: Metadata = {
  title: "Peta Navigasi — GoTransum",
  description:
    "Peta interaktif dan perencanaan rute transportasi umum Jabodetabek (KRL, MRT, LRT, TransJakarta, JakLingko).",
};

export default function PetaPage() {
  return (
    <Suspense
      fallback={
        <div className="w-screen h-dvh flex items-center justify-center bg-hud-ground text-xs font-bold text-hud-muted">
          Memuat peta navigasi GoTransum...
        </div>
      }
    >
      <TransitWorkspace />
    </Suspense>
  );
}
