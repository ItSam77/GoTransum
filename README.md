# GoTransum

Aplikasi web perencana rute transportasi umum multimoda untuk wilayah **Jabodetabek** (dari Rangkasbitung hingga Cikarang, Tangerang hingga Bogor/Nambo). GoTransum menggabungkan engine routing & geocoding berkinerja tinggi berbasis **Rust (Axum)** dengan antarmuka mobile-first berbasis **Next.js 15** dan **MapLibre GL JS**.

**Live Demo:** [go-transum.vercel.app](https://go-transum.vercel.app)

## Demo

<p align="center">
  <img src="docs/media/demo-mobile.webp" alt="Demo GoTransum di Mobile — Rute Depok ke Monumen Nasional" width="300" />
</p>
<p align="center">
  <sub>Alur pencarian rute multimoda <b>Depok → Monumen Nasional</b> (KRL Commuter Line + Skybridge Juanda + TransJakarta · Rp7.500) di <a href="https://go-transum.vercel.app">go-transum.vercel.app</a>.</sub>
</p>

## Skala Data & Cakupan

| Metrik | Cakupan |
| --- | --- |
| Halte & Stasiun Aktif | **7.462** |
| Koridor / Rute Aktif | **222** |
| Moda Transportasi | **6 moda** (KRL Commuter Line, MRT Jakarta, LRT Jakarta, LRT Jabodebek, TransJakarta BRT & Non-BRT, JakLingko Mikrotrans) |
| Lokasi Terindeks Offline (SQLite FTS5) | **434.746** (`places_index.db`) |
| POI Terkurasi | **1.715** (OSM & Overture) |

## Fitur Utama

- **Perencana Rute Multimoda (`/peta`)** — Rute A → B dengan ranking **Pareto-optimal** (mendahulukan opsi termurah dan tercepat), estimasi headway/waktu berbasis jam & hari, akses first-/last-mile jalan kaki atau ojol (**OSRM** + fallback **Valhalla** non-tol), toggle akses jalan pendek vs. ojol, serta UX mobile-first (bottom navigation, gesture bottom sheet, dan mode pinpoint peta).
- **Pencarian Lokasi Cepat & Geocoding** — Pencarian offline instan via **SQLite FTS5**, deteksi intent halte/stasiun langsung, deduplikasi berbasis OSM-verified vs. Overture, dan reverse geocoding.
- **Kalkulator Tarif (`/kalkulator`)** & **Ringkasan Tarif (`/tarif`)** — Simulasi ongkos antar-halte lintas moda sesuai **Pergub DKI Jakarta No. 31 Tahun 2026** (Mikrotrans **Rp2.000**, intramoda TransJakarta **Rp5.000**, integrasi antarmoda maks **Rp10.000** + info cashback Aplikasi JakLingko).
- **Layer Pintu Air / TMA DKI Jakarta (BanjirKu)** — Toggle opsional **Pintu Air** di `/peta` (lazy-load, popup aman berbasis DOM tanpa `innerHTML`, label status Siaga & indikator *Data mungkin usang*) serta callout fail-open di detail rute (`RouteDetailSheet`) untuk pos Siaga terdekat.
- **Panduan Kartu Pembayaran (`/kartu`)** — Kompatibilitas **Kartu JakLingko, e-Money, Flazz, TapCash, BRIZZI, JakCard, KMT, dan QRIS Tap NFC** beserta rekomendasi saldo aman.
- **Berita, Kanal Resmi & Laporan Komunitas (`/berita`)** — Tautan langsung ke kanal resmi operator (KAI Commuter, TransJakarta, MRT Jakarta, LRT Jabodebek) dan sistem laporan gangguan crowdsourced (hash pelapor FNV-1a, TTL 90 menit, konsensus >= 3 pelapor unik).

## Arsitektur

```text
OpenStreetMap + GTFS + data/curated/
                │
                ▼
      scripts/ (Python data pipeline)
      → data/build/ (graph, shapes, transfer_shapes, pois, places_index.db)
                │
                ▼
   services/routing-rs (Rust · Axum + Tokio + Moka Cache + SQLite FTS5)
   - Multi-criteria routing, estimasi tarif & jadwal, anti-loop
   - OSRM / Valhalla street routing (fallback non-tol)
   - Rate limiting per IP (tower-governor) & pre-gzipped GeoJSON
                │  HTTP JSON / GeoJSON (/api/*, /healthz)
                ▼
   apps/web (Next.js 15 · React 19 · TypeScript · Tailwind CSS v4 · MapLibre GL JS)
   - Runtime Node.js API proxy (src/app/api/[...path]/route.ts)
   - Mendukung Docker/VPS maupun hybrid deployment di Vercel
```

## Tech Stack

- **Backend:** Rust, Axum, Tokio, SQLite FTS5 (`rusqlite`), Moka Cache, `tower-governor`, `reqwest`
- **Frontend:** Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS v4, MapLibre GL JS, Lucide React
- **Data Pipeline:** Python 3.11 (`scripts/`)
- **Deployment:** Multi-stage Docker (`linux/amd64`), Docker Compose, Nginx reverse proxy, hybrid Vercel (`sin1`)

## Menjalankan Proyek

### 1. Lokal (Development / Release)

Salin `.env.example` menjadi `.env` jika ingin mengaktifkan opsional `GEMINI_API_KEY` (jika kosong, sistem otomatis memakai fallback deterministik):

```powershell
Copy-Item .env.example .env
```

Terminal 1 — Backend Rust (`:8080`):
```powershell
cd services/routing-rs
$env:DATA_DIR = "..\..\data\build"
cargo run --release
```

Terminal 2 — Frontend Next.js (`:3000`):
```powershell
cd apps/web
npm install
npm run dev
```

### 2. Docker Compose (VPS / Lokal)

```bash
docker compose up --build -d
```

Aplikasi dapat diakses di `http://localhost:3000` (healthcheck di `/healthz`).

### 3. Hybrid Deployment (Vercel + Backend VPS)

Frontend `apps/web` dapat dideploy ke **Vercel** sementara backend `routing-rs` tetap berjalan di VPS:

1. Di Vercel, atur **Root Directory** ke `apps/web`.
2. Tambahkan Environment Variable:
   - `ROUTING_API_URL` = URL publik VPS kamu (mis. `http://<IP_VPS>:3000` atau `https://domain-vps.com`, tanpa trailing slash).
   - `BANJIRKU_API_URL` *(opsional)* = URL API **BanjirKu** (mis. `http://<IP_VPS>:3005` atau `https://domain-banjirku`, tanpa trailing slash) untuk mengaktifkan layer **Pintu Air** & peringatan TMA di `/peta` via proxy `/api/banjirku/*`. Jika kosong atau tidak terjangkau, aplikasi tetap **fail-open** dan routing berjalan normal.
3. Deploy — Route Handler runtime (`apps/web/src/app/api/[...path]/route.ts` & `apps/web/src/app/healthz/route.ts`) akan meneruskan request `/api/*` ke VPS tanpa isu CORS atau Mixed Content.

## Pengujian

```powershell
# Rust unit tests (10) & end-to-end parity tests (34)
cd services/routing-rs
cargo test

# TypeScript type check
cd apps/web
npx tsc --noEmit
```

## Struktur Proyek

```text
.
├── apps/
│   └── web/               # Next.js 15 frontend, MapLibre GL JS, runtime API proxy
├── services/
│   └── routing-rs/        # Rust Axum routing, geocoding FTS5, fare & report engine
├── data/
│   ├── curated/           # Data headway, jadwal khusus, skybridge/JPO, dan tarif
│   └── build/             # Output graf transit, shapes, POI (places_index.db di-ignore)
├── deploy/
│   └── nginx/             # Contoh konfigurasi reverse proxy & rate limiting Nginx
├── scripts/               # Pipeline Python offline, QA audit & enrichment POI
├── docker-compose.yml     # Orkestrasi container routing-rs + web
├── .env.example           # Contoh environment variables
└── README.md
```

## Atribusi

Data peta dan jaringan dasar © OpenStreetMap contributors (ODbL).
Data Tinggi Muka Air (TMA) © Dinas Sumber Daya Air (SDA) Provinsi DKI Jakarta · BanjirKu.
