---
name: Where — Jabodetabek Transit HUD
description: Sistem antarmuka Tactical Anime HUD siang hari untuk perencanaan rute integrasi Jabodetabek berbasis Next.js, MapLibre GL, dan Rust routing engine.
colors:
  hud-ground: "#eef4fa"
  hud-panel: "#ffffff"
  hud-inset: "#edf3f9"
  hud-navy: "#0f172a"
  hud-navy-soft: "#1e293b"
  hud-cyan: "#0284c7"
  hud-cyan-deep: "#0369a1"
  hud-cyan-bright: "#38bdf8"
  hud-cyan-tint: "#e0f2fe"
  hud-border: "#cbd5e1"
  hud-ink: "#0f172a"
  hud-muted: "#475569"
  krl-red: "#d62126"
  mrt-crimson: "#e30613"
  lrt-jakarta-magenta: "#c2185b"
  lrt-jabodebek-blue: "#0072bc"
  tj-brt-cobalt: "#1d4ed8"
  jaklingko-blue: "#00609c"
  state-ok: "#16a34a"
  state-ok-bg: "#dcfce7"
  state-warn: "#b45309"
  state-warn-bg: "#fef3c7"
  state-bad: "#b91c1c"
  state-est: "#2563eb"
typography:
  display:
    fontFamily: "Chakra Petch, M PLUS 1p, system-ui, sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "0.02em"
  title:
    fontFamily: "Chakra Petch, M PLUS 1p, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 700
    lineHeight: 1.3
    letterSpacing: "0.01em"
  body:
    fontFamily: "M PLUS 1p, Segoe UI, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "0em"
  label:
    fontFamily: "M PLUS 1p, Segoe UI, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 700
    lineHeight: 1.35
    letterSpacing: "0.02em"
rounded:
  none: "0px"
  sm: "4px"
  md: "8px"
  pill: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
components:
  button-primary:
    backgroundColor: "{colors.hud-cyan}"
    textColor: "{colors.hud-panel}"
    rounded: "{rounded.sm}"
    padding: "8px 14px"
  button-primary-hover:
    backgroundColor: "{colors.hud-cyan-deep}"
  button-secondary:
    backgroundColor: "{colors.hud-panel}"
    textColor: "{colors.hud-ink}"
    rounded: "{rounded.sm}"
    padding: "6px 10px"
  input-search:
    backgroundColor: "{colors.hud-panel}"
    textColor: "{colors.hud-ink}"
    rounded: "{rounded.sm}"
    padding: "8px 10px"
  card-default:
    backgroundColor: "{colors.hud-panel}"
    textColor: "{colors.hud-ink}"
    rounded: "{rounded.md}"
    padding: "12px"
---

## Overview

Where adalah aplikasi perencana rute transportasi publik Jabodetabek dengan pendekatan **Tactical Anime HUD** siang hari: panel keramik putih bersih (`#ffffff`), aksen cyan taktis (`#0284c7`), plat sudut miring 45° (`.hud-chamfer`), dan jangkar bar komando navy gelap (`#0f172a`). Seluruh layar berpusat pada kanvas peta vektor MapLibre full-bleed yang terharmonisasi dengan palet biru-es siang hari tanpa ilustrasi karakter atau dekorasi berlebih.

Prinsip inti antarmuka:
- **Peta menjadi panggung utama:** kanvas peta vektor menampung marker A/B, garis jalan kaki/ojol putus-putus, serta lintasan operator resmi, sementara panel kontrol mengambang ringkas di sisi kiri dan dapat disembunyikan kapan saja.
- **Keterbacaan angka & ketidakpastian:** seluruh tarif (`Rp`), durasi (`mnt`), jarak, dan latensi mesin routing memakai `tabular-nums`, sedangkan segmen estimasi (TransJakarta dan ojol) wajib dibingkai garis putus-putus (`border-dashed`).

## Colors

- **Permukaan HUD:** `hud-ground` (`#eef4fa`) untuk latar peta dan kanvas, `hud-panel` (`#ffffff`) untuk panel mengambang dan kartu aktif, serta `hud-inset` (`#edf3f9`) untuk kotak rantai rute dan blok rincian tarif.
- **Aksen & Bingkai:** `hud-navy` (`#0f172a`) untuk bar komando atas, tab aktif, dan pill latensi; `hud-cyan` (`#0284c7`) / `hud-cyan-deep` (`#0369a1`) untuk aksi utama dan cincin fokus; `hud-cyan-bright` (`#38bdf8`) untuk indikator status aktif pada bar gelap; `hud-border` (`#cbd5e1`) untuk garis hairline 1px.
- **Warna Resmi Operator (tidak diubah agar identik dengan peta):** KRL Commuter (`#d62126` & per jalur), MRT Jakarta (`#e30613`), LRT Jakarta (`#c2185b`), LRT Jabodebek (`#0072bc`), TransJakarta (`#1d4ed8` + kode koridor), dan JakLingko Mikrotrans (`#00609c`).
- **Status & Estimasi:** `state-ok` / `state-ok-bg` untuk tarif integrasi dan status normal, `state-warn` / `state-warn-bg` untuk peringatan ojol `>= 1.5 km`, serta `state-est` (`#2563eb`) + `border-dashed` untuk nilai estimasi.

## Typography

- **Display (`Chakra Petch`, 500–700):** judul bar komando (`Where · Jabodetabek HUD`), heading rute, penanda latensi `RUST · ms`, serta tombol aksi utama.
- **Body (`M PLUS 1p`, 400–800):** teks instruksi langkah perjalanan, alamat/pencarian jalan bebas, keterangan tarif integrasi, dan label filter.
- **Tabular Numerals (`.tabular-nums`):** wajib pada seluruh tarif, waktu tempuh, jarak, dan skor. Ukuran teks minimum antarmuka dijaga `>= 0.75rem`.

## Layout

- **Desktop (`>= 768px`):** kanvas peta MapLibre mengisi `100vw × 100vh` (`fixed inset-0`), dilengkapi Floating Top Command Bar (`HeaderBar`, tinggi ~52px) di bagian atas dan Floating Collapsible Left Tactical HUD Dock (`412px`) di sisi kiri (`z-20`) dengan tombol `Sembunyikan` / `Buka Panel HUD`.
- **Mobile (`< 768px`):** header mengalir di atas area kerja dalam tata letak fleksibel agar tidak menimpa peta/panel, sementara pergantian antara `HUD & Rute` dan `Peta Taktis` memakai bottom pill switcher mengambang (`z-30`).

## Elevation & Depth

- **Kartu & Kontrol Dalam Panel:** datar (`box-shadow: none`) dengan pembatas `1px solid #cbd5e1` (`.hud-surface`), membedakan kartu aktif lewat border cyan `#0284c7` dan sorotan `#e0f2fe/40`.
- **Panel Mengambang di Atas Peta:** memakai `.hud-surface` dengan bayangan terukur (`0 10px 28px -10px rgba(15, 23, 42, 0.22), 0 2px 8px rgba(15, 23, 42, 0.08)`) agar terbaca jelas di atas peta vektor siang hari.

## Shapes

- **Plat Chamfer Taktis (`.hud-chamfer`):** `clip-path` memotong sudut kiri-atas dan kanan-bawah sebesar `10px` pada bar komando atas, dock taktis kiri, serta kontrol mengambang di peta.
- **Badge & Segmen:** pill rute dan kode moda memakai radius `4px` (`sm`) untuk kesan instrumen teknis; kontrol pin, input, dan tombol memakai `4px` atau `8px`.

## Components

- **Top Command Bar (`HeaderBar`):** bilah `#0f172a` dengan chamfer 45°, indikator pulsa cyan `#38bdf8`, status jam operasional (`Pagi`/`Siang`/`Malam`), tautan `Muat Ulang Peta`, dan badge latensi mesin Rust.
- **Location Composer (`LocationInput`, `RouteComposer`):** dua kolom input A → B bebas alamat/koordinat dengan saran cepat, tombol `Tukar A/B`, `Pin A`, `Pin B`, serta tombol penuh `Cari 3 Rute Terbaik`.
- **Transit-Sign Route Ribbon (`RouteCard`):** pita rantai moda horizontal dalam `hud-inset` (`#edf3f9`) yang menampilkan segmen jalan/ojol dan pill koridor operator berwarna resmi; segmen TransJakarta (`isEstimated`) selalu memakai `border-dashed`.
- **Tariff & Mode Filters (`RouteCard`, `RecommendationsPanel`):** rincian tarif per leg (KRL, MRT, LRT, TJ BRT/Non-BRT, Tarif Integrasi, Ojol) dan sakelar `< 1.5 km` untuk rekomendasi destinasi.

## Do's and Don'ts

### Do:
- **Do** gunakan `.tabular-nums` pada seluruh nominal Rupiah, rentang menit, jarak, dan badge latensi.
- **Do** pakai `border-dashed` + label teks `(estimasi)` pada setiap angka dan segmen TransJakarta serta estimasi ojol.
- **Do** gunakan ikon SVG garis (`strokeWidth={1.75}` / `2`) dan kelas `.hud-chamfer` / `.hud-surface` tanpa garis aksen satu sisi.

### Don't:
- **Don't** menambahkan emoji ke elemen UI, peta, atau tombol kontrol.
- **Don't** memakai `border-left` dekoratif pada kartu peringatan, atau teks kicker uppercase di atas judul.
- **Don't** menurunkan ukuran teks UI di bawah `0.75rem`, dan jangan mengunci asal (A) hanya pada daftar stasiun.
