# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary:** Komuter harian di kawasan Jabodetabek (termasuk ujung koridor KRL seperti Rangkasbitung, Cikarang, Bogor/Nambo, Tangerang, serta LRT Jabodebek dan TransJakarta BRT) yang perlu membandingkan alternatif rute transit beserta rincian biayanya dari alamat/pin awal menuju alamat tujuan, sekaligus menemukan tempat di DKI Jakarta yang mudah dijangkau dengan transportasi umum.

## Product Purpose

Jakarta Transit Guide membantu pengguna menentukan tempat tujuan di Jakarta dan cara menuju ke sana secara **transit-first**: perjalanan utama menggunakan KRL, MRT, LRT Jakarta, LRT Jabodebek, dan TransJakarta BRT, sedangkan jalan kaki dan ojol hanya dipakai sebagai penghubung awal/akhir (*first/last mile*). Seluruh logika routing, perhitungan tarif resmi, scoring tempat, dan penyusunan itinerary berjalan 100% statis di browser tanpa backend maupun API berbayar.

## Positioning

Setiap rekomendasi tempat dan setiap rute A → B disertai penjelasan langkah demi langkah yang transparan ("Cara ke sana"), rincian tarif resmi per segmen (plus pembanding estimasi biaya ojol langsung), rentang waktu tunggu berbasis headway, serta pemisahan tegas antara waktu operasional rel dan waktu **estimasi** untuk TransJakarta BRT dan ojol.

## Operating Context

- **Penggunaan harian:** Komuter membuka aplikasi di laptop atau ponsel sebelum berangkat untuk mengecek tempat buka/tutup, ketersediaan transit pulang, atau membandingkan hingga 3 opsi rute dari titik alamat rumah ke kantor/tujuan.
- **Sumber data:** OpenStreetMap (Overpass API, Nominatim/Photon untuk pencarian jalan bebas) dan GTFS resmi TransJakarta (`file_gtfs.zip`), ditambah kurasi manual di `data/curated/`.

## Capabilities and Constraints

- **Cakupan jaringan MVP v1:** KRL Commuter Line Jabodetabek (Bogor/Nambo, Cikarang, Rangkasbitung, Tangerang, Tanjung Priok), MRT Jakarta, LRT Jakarta (Fase 1A + 1B), LRT Jabodebek (Cibubur & Bekasi), dan TransJakarta BRT (Koridor 1–14 + lintas koridor BRT). Layanan `non_brt` dan `mikrotrans` ditunda untuk tahap lanjutan secara aditif tanpa mengubah kontrak skema JSON.
- **Cakupan POI:** Tempat di dalam batas administratif DKI Jakarta (`kafe`, `museum`, `taman`, `wisata`, `kuliner`, `mal_belanja`, `budaya`).
- **Arsitektur statis:** HTML, CSS, JavaScript ES modules tanpa framework, Leaflet + tile OpenStreetMap; dibangun untuk hosting GitHub Pages.
- **Aturan transparansi data:** Semua waktu tempuh dan tunggu TransJakarta BRT wajib diberi label `estimasi`; waktu tunggu ditampilkan sebagai rentang (`headway / 2`); tarif ojol dihitung dari aturan Zona II Kemenhub dan wajib bertanda `estimasi`; tempat Tier 3 (> 20 menit jalan kaki) menampilkan keterangan kebutuhan ojol secara eksplisit.
- **Bahasa antarmuka:** Seluruh teks UI berbahasa Indonesia.
- **Atribusi wajib:** Data peta © OpenStreetMap contributors (ODbL) dan Data BRT © PT Transportasi Jakarta (CC BY 4.0).

## Evidence on Hand

- Graf transit & kontrak data statis: `data/build/graph.json`, `data/build/stops.json`, `data/build/lines.json`, `data/build/line_stops.json`, `data/build/headways.json`, `data/build/transfers.json`
- POI DKI terkurasi & akses transit: `data/build/pois.json`, `data/build/poi_access.json`
- Tarif GTFS resmi TransJakarta: `data/raw/gtfs_transjakarta/fare_attributes.txt`
- Data kurasi & validasi pipeline: `data/curated/headways.json`, `data/curated/interchanges.json`, `data/curated/incomplete_routes.json`, `data/curated/official_rail_stations.json`

## Product Principles

1. **Transit-first & jujur soal ketidakpastian:** Utamakan rute kereta dan BRT; tandai secara visual dan tekstual setiap data yang bersifat `estimasi`.
2. **Dapat dijelaskan (*explainable*):** Setiap skor rekomendasi, tarif per segmen, dan perbandingan terhadap ojol harus bisa ditelusuri rinciannya tanpa kotak hitam.
3. **Mulai dari titik nyata pengguna:** Pengguna boleh mengetik nama jalan atau menjatuhkan pin bebas di peta Jabodetabek tanpa dipaksa memilih kode stasiun lebih dulu.
4. **Ringan & statis:** Tetap berjalan mulus tanpa server backend maupun dependensi framework berat.

## Accessibility & Inclusion

- Kontras teks memenuhi standar WCAG AA (≥ 4,5:1 untuk teks isi dan placeholder, ≥ 3:1 untuk teks besar).
- Navigasi keyboard lengkap dengan indikator `:focus-visible` yang jelas, label terhubung ke setiap input, dan tombol `Daftar` / `Peta` pada layar ponsel agar nyaman dioperasikan dengan satu tangan.
