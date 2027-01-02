import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "GoTransum — Navigasi Transportasi Umum Jabodetabek",
    short_name: "GoTransum",
    description:
      "Panduan rute transportasi umum Jabodetabek (KRL, MRT, LRT, TransJakarta, JakLingko) dengan Tarif Integrasi dan akses rute tersimpan offline.",
    start_url: "/?source=pwa",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#f6f9fc",
    theme_color: "#0f172a",
    lang: "id",
    categories: ["travel", "navigation", "utilities"],
    icons: [
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
    shortcuts: [
      {
        name: "Cari Rute",
        short_name: "Peta",
        description: "Buka peta interaktif & rute tersimpan",
        url: "/peta?fromLanding=1",
        icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }],
      },
      {
        name: "Tarif & Pembayaran",
        short_name: "Tarif",
        description: "Lihat acuan tarif, aturan moda & panduan kartu",
        url: "/tarif",
        icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }],
      },
    ],
  };
}
