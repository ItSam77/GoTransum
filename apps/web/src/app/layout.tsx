import type { Metadata, Viewport } from "next";
import { Chakra_Petch, M_PLUS_1p } from "next/font/google";
import "./globals.css";

const mPlus1p = M_PLUS_1p({
  subsets: ["latin"],
  weight: ["400", "500", "700", "800"],
  display: "swap",
  variable: "--font-m-plus-1p",
  adjustFontFallback: true,
});

const chakraPetch = Chakra_Petch({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  display: "swap",
  variable: "--font-chakra-petch",
  adjustFontFallback: true,
});

export const metadata: Metadata = {
  title: "GoTransum — Navigasi Transportasi Umum Jabodetabek",
  description:
    "Panduan rute transportasi umum Jabodetabek (KRL, MRT, LRT, TransJakarta, JakLingko) dengan Tarif Integrasi.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="id" className={`${mPlus1p.variable} ${chakraPetch.variable}`}>
      <body className="antialiased">{children}</body>
    </html>
  );
}
