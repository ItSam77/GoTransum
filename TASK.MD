# GoTransit — AI Engineering Roadmap (`TASK.MD`)

Prinsip utama: **jangan pakai LLM untuk hal yang sudah cepat & pasti di Rust** (graph routing, hitung tarif, filter jam operasi). Gunakan AI hanya pada lapisan **bahasa natural, pemahaman konteks, dan pengolahan/audit data offline**, supaya tetap akurat, cepat, hemat biaya, dan aman dari sisi TnC.

---

## Prioritas 1 — High Impact & Cepat Jadi (POC Lokal)

### 1. Natural Language Trip & Itinerary Planner (Function Calling → Rust Engine)
- **Tujuan:** User bisa mengetik kalimat bebas (contoh: *"Dari Pamulang mau nongkrong kafe estetik dekat MRT sekitar jam 3 sore, budget maksimal 20 ribu, pulang sebelum jam 8."*).
- **Pendekatan:**
  - [x] Buat endpoint `POST /api/ai/plan` tipis (`services/routing-rs/src/api.rs` + `services/routing-rs/src/ai.rs`).
  - [x] Gunakan LLM dengan *structured output* / JSON schema untuk mengekstrak parameter: `origin_query`, `dest_query`, `category`, `budget_idr`, `depart_time`, `day_type`, `return_before`, `prefer_modes` (+ fallback deterministik).
  - [x] Validasi output JSON secara ketat (guardrail rentang jam, panjang teks, nilai enum mode/kategori).
  - [x] Resolve lokasi lewat geocoding lokal dan eksekusi rute/itinerary lewat fungsi Rust yang sudah ada (`router.rs` & `recommend.rs`). Semua angka waktu & tarif **wajib** berasal dari Rust agar bebas halusinasi.
  - [x] Tambahkan *rate limit* ketat per IP dan cache hasil parsing untuk query serupa.
  - [x] UI input ringkas opsional di landing page (`apps/web/src/components/AiTripPlanner.tsx` via tab `Tanya Rute AI` di `LandingPage.tsx`).

### 2. Fallback Semantic / Query Rewriter untuk Geocoding
- **Tujuan:** Menangani typo berat, slang, dan pencarian deskriptif (contoh: *"stasiun mgri"*, *"gandaria sity"*, *"RS dekat GI"*, *"kampus negeri di Depok"*).
- **Pendekatan:**
  - [x] Pertahankan SQLite FTS5 (`services/routing-rs/src/geocode.rs`) sebagai jalur utama di setiap keystroke (latensi tetap instan & biaya nol).
  - [x] Panggil AI *query rewriter* **hanya sebagai fallback** saat hasil lokal FTS5/remote `< 2` hasil pada mode `full`.
  - [x] Batasi jumlah token input/output, timeout pendek (2,5 detik), dan cache mapping `query_raw -> normalized_queries` di memory (Moka).
  - [x] Tetap filter semua kandidat koordinat dengan `is_within_service_coverage` agar tidak keluar batas Jabodetabek/KRL.

---

## Prioritas 2 — Peningkatan UX

### 3. Penjelasan Rute & Strategi Transit Kontekstual (Cache)
- **Tujuan:** Merangkum trade-off antar opsi rute dalam 2–3 kalimat yang natural (contoh: *"Pilih Opsi 1 kalau santai karena hemat Rp8.000 dan cukup sekali naik TJ; pilih Opsi 2 lewat MRT kalau jam pulang kantor karena lebih tahan macet."*).
- **Pendekatan:**
  - [x] Buat endpoint `POST /api/ai/explain-route` yang hanya menerima ringkasan numerik terstruktur dari `routes`.
  - [x] Cache hasil berdasarkan key `(origin_label, dest_label, period, route_signatures)` di memory (Moka).
  - [x] Render secara non-blocking di `TransitWorkspace.tsx` (di bawah kartu rute) dengan fallback bersih jika API AI timeout atau key tidak diset.

---

## Prioritas 3 — Kualitas Data & Operasional (Offline / Semi-Otomatis)

### 4. AI QA / Anomaly Detection untuk Jaringan Transit (Batch Offline)
- **Tujuan:** Mendeteksi keanehan rute dan data secara otomatis sebelum rilis image Docker baru.
- **Pendekatan:**
  - [x] Buat script evaluasi offline `scripts/ai_qa_audit.py` yang menguji 18 pasangan OD Jabodetabek, geocode typo, dan akses jalan tol.
  - [x] Deteksi otomatis:
    - Rute memutar / boomerang & same-line U-turn loop.
    - Urutan Pareto termurah/tercepat & anomali durasi vs jarak garis lurus.
    - Kegagalan polyline jalan kaki/ojol termasuk titik tol.
  - [x] Simpan laporan hasil eval sebagai Markdown (`--out scripts/qa_report.md`, opsional `--with-ai`).

### 5. Enrichment & Klasifikasi Otomatis 1.700+ POI
- **Tujuan:** Memperkaya metadata rekomendasi tempat di `services/routing-rs/src/recommend.rs`.
- **Pendekatan:**
  - [x] Buat pipeline batch offline `scripts/enrich_pois.py` (`--offline` rule-based atau batch Gemini, `--dry-run`, `--resume`) untuk `vibe_tags`, `est_visit_min`, dan `short_desc_id`.
  - [x] Simpan hasil enrichment ke `data/build/pois_enriched.json` agar **tidak** ada biaya LLM saat runtime.

### 6. Klasifikasi Laporan Gangguan Berbasis Crowdsourcing (Aman TnC)
- **Tujuan:** Alternatif aman TnC untuk info gangguan operasional (menggantikan scraping media sosial).
- **Pendekatan:**
  - [x] Sediakan form lapor cepat dari pengguna di `/berita` (`CommunityReportCard.tsx`).
  - [x] Gunakan AI (`classify_disruption_report` + fallback aturan) untuk validasi, ekstraksi koridor/arah/jenis kendala, dan deteksi spam.
  - [x] Terapkan ambang konsensus (`>= 3` pelapor unik dalam 90 menit) sebelum badge peringatan ditampilkan di `RouteCard.tsx`.
  - [x] Tidak menyimpan IP mentah/data pribadi (hanya FNV-1a salted hash).

---

## Guardrail Keamanan, Biaya & TnC
- [x] Simpan API key hanya di `.env` (lokal, sudah di-`.gitignore` & `.dockerignore`) atau env var container di server (`.env.example` & `docker-compose.yml`); tidak pernah diekspos ke client bundle.
- [x] Pasang rate limit ketat (`gotransit_ai` di Nginx & `GovernorLayer` khusus AI/report di Rust) & batas panjang input pada semua endpoint AI.
- [x] Gunakan timeout pendek + graceful fallback sehingga jika provider AI lambat/down, routing inti GoTransit tetap normal 100%.
- [x] Jangan tambahkan scraping sumber tertutup yang melanggar Terms & Conditions.
- [x] Selalu pisahkan **kalkulasi deterministik (Rust)** dari **interpretasi bahasa (LLM)**.

## Yang Tidak Perlu Menggunakan AI
- Graph routing & pengurutan Pareto termurah/tercepat (`services/routing-rs/src/router.rs`).
- Perhitungan tarif & potongan integrasi JakLingko (`services/routing-rs/src/fares.rs`).
- Filter jadwal operasional harian / jam sibuk & pengecekan batas jangkauan wilayah.
- Pengambilan polyline jalan kaki/ojol (`services/routing-rs/src/street.rs`).

---

## Catatan Status Repo Saat Ini (2026-12-21)
- [x] Perbaikan pengurutan rute termurah & tercepat (Pareto-optimal) di `services/routing-rs/src/router.rs` + test regresi (`27 passed`).
- [x] Fallback Valhalla `motorcycle` bebas tol untuk akses ojol dekat jalan tol di `services/routing-rs/src/street.rs` + unit test (`1 passed`).
- [ ] Restart/rebuild backend lokal & build/push image `itsam77/gotransit:routing-v3` dan `itsam77/gotransit:web-v8` (`:latest`) saat siap deploy ke VPS.
