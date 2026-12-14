# Jakarta Transit Guide

Rekomendasi tempat di Jakarta yang **transit-first**: tempat diprioritaskan berdasarkan seberapa mudah dicapai dengan KRL, MRT, LRT, dan TransJakarta. Jalan kaki, JakLingko, dan ojol hanya dipakai sebagai penghubung terakhir.

Batas wilayah jaringan transit: **Jabodetabek** (KRL sampai Rangkasbitung, Cikarang, Bogor/Nambo, Tangerang; LRT Jabodebek sampai Harjamukti/Jatimulya; TJ BRT termasuk Puri Beta). Batas wilayah POI tahap awal: **DKI Jakarta**.

> **Catatan cakupan MVP v1:** Fokus awal pada **KRL, MRT, LRT Jakarta, LRT Jabodebek, dan TransJakarta BRT**. Layanan `non_brt` dan `mikrotrans` ditunda untuk tahap lanjutan dan dapat ditambahkan kemudian secara aditif tanpa mengubah skema JSON ataupun kode frontend.

## Tujuan

- Menampilkan tempat (kafe, museum, taman, dll.) beserta **cara ke sana via transit**.
- Rekomendasi **rule-based** (bisa dijelaskan, tanpa data pengguna).
- Data berasal dari OpenStreetMap + data curated manual.
- Hasil akhir berupa situs statis tanpa backend.

## Arsitektur

```
Overpass API (OSM) + GTFS ──► data/raw/
                                  │
data/curated/ ────────────────────┤  (headway, jadwal operasional, skybridge, tarif)
                                  ▼
                      scripts/ (Python data pipeline)
                      -> data/build/*.json (graph, shapes, transfer_shapes, pois)
                                  │
                                  ▼
             services/routing-rs (Rust · Axum 0.8 + Tokio + Moka Cache)
             - Muat graf ke RAM (~2.603 stops), routing < 2 ms
             - Tarif Integrasi JakLingko, jadwal jam/hari, anti-loop, OSRM/Valhalla cache
                                  │  HTTP JSON / GeoJSON (/api/*)
                                  ▼
             apps/web (Next.js App Router + TypeScript + Tailwind v4 + MapLibre GL JS)
             - Native WebGL vector map, 0 KB download graph.json ke browser
```

## Tech Stack

- **Data Pipeline:** Python 3.11 (`scripts/`) menghasilkan `data/build/*.json`
- **Routing & Geo API:** Rust (`Axum 0.8`, `Tokio`, `Serde`, `Moka 0.12`, `tower-governor 0.8`, `reqwest`) di `services/routing-rs`
- **Frontend & Map:** Next.js 15 (App Router, `output: "standalone"`), TypeScript, Tailwind CSS v4, `lucide-react`, native `maplibre-gl` di `apps/web`
- **Deploy:** Multi-stage Docker & `docker-compose.yml`

## Menjalankan Secara Lokal & Docker

### 1. Jalankan Lokal (Development / Release)
Terminal 1 — Engine Rust (`:8080`):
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

### 2. Menjalankan Parity Test Rust
```powershell
cd services/routing-rs
cargo test
```

### 3. Jalankan via Docker Compose
```powershell
docker compose up --build
```
Aplikasi dapat diakses di `http://localhost:3000`.

## Cakupan Moda

| Moda | Posisi | Waktu | `time_confidence` |
|---|---|---|---|
| KRL | OSM `railway=station` | Jadwal resmi KAI Commuter | `scheduled` |
| MRT | OSM | Jam operasional + headway resmi | `headway` |
| LRT Jakarta / LRT Jabodebek | OSM | Jam operasional + headway resmi | `headway` |
| TransJakarta BRT | OSM `highway=bus_stop`, relasi `route=bus` | Estimasi headway | `estimated` |
| TransJakarta non-BRT | OSM | Estimasi headway | `estimated` |
| Mikrotrans / JakLingko | OSM | Estimasi headway | `estimated` |

Catatan:
- Ketersediaan GTFS tiap operator **belum diverifikasi**. Cek Jakarta Open Data dan Mobility Database. Jika ada, impor; jika tidak, pakai data curated.
- Halte non-BRT dan mikrotrans paling sering tidak lengkap di OSM. **Jangan menebak urutan halte**; daftarkan di `data/curated/` untuk diisi manual.
- Rute transjabodetabek / lintas aglomerasi diperluas ke Jabodetabek untuk jaringan transit (KRL, MRT, LRT, TJ BRT), sementara POI tahap awal dibatasi di DKI Jakarta.

## Skema Data

```
stops        (id, name, mode, stop_type, direction, lat, lon, osm_id, parent_id, is_interchange, source)
lines        (id, mode, name, color, first_dep, last_dep, is_24h)
line_stops   (line_id, direction, seq, stop_id, ride_min_from_prev, time_confidence)
headways     (line_id, period, headway_min_low, headway_min_high, confidence)
transfers    (from_stop_id, to_stop_id, walk_min)
pois         (id, name, category, lat, lon, tags_json)
poi_access   (poi_id, stop_id, walk_m, walk_min, tier)
```

Keterangan:
- `stop_type`: `rail`, `brt`, `non_brt`, `mikrotrans`.
- `direction`: halte non-BRT biasanya per arah; hubungkan pasangan seberang jalan lewat `parent_id`.
- `parent_id`: menggabungkan stasiun/halte terintegrasi (mis. Dukuh Atas) agar tidak dihitung ganda.
- `period`: `peak`, `offpeak`, `night`.
- `time_confidence`: `scheduled` | `headway` | `estimated`.
- `tier`: 1 = jalan kaki dari stasiun/halte (≤ 10 menit), 2 = JakLingko/jalan kaki dari halte terdekat, 3 = butuh ojol.

### Contoh data curated (headway TJ)

```json
{
  "line": "K1",
  "mode": "brt",
  "headway": {"peak": [4, 8], "offpeak": [8, 15], "night": [15, 30]},
  "first": "05:00",
  "last": "22:00",
  "time_confidence": "estimated"
}
```

## Graf Transit

- **Node:** stasiun/halte dan POI.
- **Edge ride:** antar stasiun/halte berurutan dalam satu lini, bobot = menit.
- **Edge transfer:** antar moda di titik integrasi (Dukuh Atas/BNI City, Manggarai, Tanah Abang, dll.), bobot 3-10 menit, **dibuat manual**.
- **Edge walk:** POI ke stasiun/halte terdekat, bobot = jarak / 4,5 km/jam.

Estimasi waktu tempuh TJ (tanpa jadwal asli):
- BRT jalur khusus: sekitar 2-3 menit per halte, atau jarak / 20 km/jam.
- Non-BRT / jalur campur: jarak / 12 km/jam dengan buffer lebih besar.
- Waktu tunggu: `headway / 2`, ditampilkan sebagai rentang, bukan angka tunggal.

## Aturan Scoring

```
skor = bobot_kategori
     + bobot_akses          (tier 1 > 2 > 3)
     - penalti_waktu        (menit total dari titik asal)
     - penalti_transfer     (per pindah moda)
     - penalti_estimasi     (TJ; non-BRT lebih besar dari BRT)
     + bonus_data_lengkap   (opening_hours, website)
```

Aturan tambahan:
- Sembunyikan tempat yang tutup (dari `opening_hours`) dan pastikan transit masih beroperasi untuk perjalanan pulang.
- Tempat tier 3 tetap boleh muncul dengan penalti dan label jelas (mis. "butuh ojol dari Stasiun X, sekitar 10 menit").
- Tampilkan **cara ke sana** di setiap rekomendasi, mis. "MRT Bundaran HI → Blok M, jalan 6 menit, total sekitar 35 menit".
- Beri label "estimasi" pada semua waktu yang `time_confidence = estimated`.
- Itinerary: 3-5 tempat berurutan berdasarkan waktu tempuh transit terpendek, bukan jarak lurus.

## Alur Pengerjaan

1. **Data:** tarik semua stasiun KRL/MRT/LRT dan semua halte TransJakarta (BRT, non-BRT, mikrotrans) dalam batas DKI. Simpan per moda dan `stop_type` dengan `osm_id` dan sumber. Laporkan: halte tanpa nama, nama duplikat, di luar polygon DKI, tanpa relasi rute, nama tidak cocok dengan data resmi. **Berhenti untuk validasi manual.**
2. **Rute dan headway:** relasi OSM lengkap → bangun `line_stops` otomatis; tidak lengkap → daftarkan di `data/curated/`. Semua waktu TJ `estimated`.
3. **Graf dan akses:** bangun graf, hitung `poi_access` dan tier.
4. **Frontend:** peta, filter kategori, scoring, label "cara ke sana", itinerary. Mulai setelah skema JSON final.

Catatan teknis Overpass: ribuan halte, jadi pecah query per kota administrasi atau per kotak area, dan cache hasil mentah di `data/raw/`.

## Struktur Proyek

```
Where/
├── apps/
│   └── web/               # Next.js App Router + TypeScript + Tailwind v4 + MapLibre GL JS
├── services/
│   └── routing-rs/        # Rust Axum routing engine, Tarif Integrasi, Moka cache
├── data/
│   ├── curated/           # headway TJ, jadwal operasional, skybridge, tarif
│   └── build/             # JSON graf transit, shapes & POI pre-compute
├── scripts/               # pipeline Python (fetch_osm, build_routes, build_shapes, build_graph, compute_access)
├── docker-compose.yml     # orkestrasi production Next.js + routing-rs
├── DESIGN.md
├── PRODUCT.md
└── README.md
```

## Aturan untuk Agent

- Baca README ini sebelum mulai, ikuti Tech Stack, jangan menambah dependency tanpa bertanya.
- Jangan lanjut ke tahap berikutnya sebelum output tahap sebelumnya divalidasi.
- Jangan mengarang data: jika tidak ada di OSM atau data curated, tandai sebagai kosong dan laporkan.
- Skema JSON di atas adalah **kontrak** antar tahap; perubahan skema harus disetujui dulu.
- Semua data yang bukan jadwal resmi wajib diberi `time_confidence`.
- Teks UI dalam bahasa Indonesia.

## Lisensi dan Atribusi                   

Data peta © OpenStreetMap contributors (ODbL). Cantumkan atribusi di UI.