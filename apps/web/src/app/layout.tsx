import type { Metadata, Viewport } from "next";
import { Chakra_Petch, M_PLUS_1p } from "next/font/google";
import "./globals.css";

const mPlus = M_PLUS_1p({
  subsets: ["latin"],
  weight: ["400", "500", "700", "800"],
  variable: "--font-mplus",
  display: "swap",
});

const chakra = Chakra_Petch({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-chakra",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Jakarta Transit Guide — Jabodetabek → DKI",
  description:
    "Panduan rute transit Jabodetabek (TransJakarta BRT & Non-BRT, KRL, MRT, LRT Jakarta & Jabodebek) dengan Tarif Integrasi JakLingko.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="id" className={`${mPlus.variable} ${chakra.variable}`}>
      <body className="antialiased">{children}</body>
    </html>
  );
}
