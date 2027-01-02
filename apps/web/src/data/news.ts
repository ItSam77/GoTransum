export type NewsCategory = "Info Layanan" | "Panduan";

export interface TransitNewsItem {
  id: string;
  category: NewsCategory;
  title: string;
  summary: string;
  date: string;
  source: string;
  readTime: string;
  body?: string[];
  url?: string;
  featured?: boolean;
}

export const CURATED_TRANSIT_NEWS: TransitNewsItem[] = [
  {
    id: "reklasifikasi-kode-rute-1x-7x-8p-2027",
    category: "Info Layanan",
    title:
      "Kode Rute S21, S22, dan D21 Resmi Berubah Jadi 1X, 7X, dan 8P (Tarif Non-BRT Rp5.000)",
    summary:
      "Mulai 2 Januari 2027, rute Ciputat–CSW (S21 → 1X), Ciputat–Kampung Rambutan (S22 → 7X), dan UI–Lebak Bulus (D21 → 8P) direklasifikasi menjadi layanan Non-BRT dengan tarif maksimal Rp5.000/3 jam.",
    date: "2 Jan 2027",
    source: "Dishub DKI Jakarta · Kepkadishub e-0324/2026",
    readTime: "2 mnt baca",
    featured: true,
    body: [
      "Berdasarkan Keputusan Kepala Dinas Perhubungan Provinsi DKI Jakarta Nomor e-0324 Tahun 2026 (turunan Pergub DKI No. 31 Tahun 2026), Pemprov DKI dan PT TransJakarta resmi mengubah kode sekaligus status layanan tiga rute perbatasan mulai awal Januari 2027 sebagai tindak lanjut masukan komuter harian dari kawasan Ciputat dan Depok/UI.",
      "Pemetaan perubahan kode rute: S21 menjadi 1X (Ciputat – CSW), S22 menjadi 7X (Ciputat – Kampung Rambutan), dan D21 menjadi 8P (Universitas Indonesia – Lebak Bulus).",
      "Dengan status baru sebagai layanan Non-BRT TransJakarta, ketiga rute tersebut tidak lagi dikenakan tarif Transjabodetabek Rp10.000, melainkan mengikuti tarif intramoda maksimal Rp5.000 untuk durasi 3 jam — sudah termasuk bebas berpindah antar layanan BRT, Non-BRT, dan Mikrotrans dengan kartu uang elektronik yang sama serta melakukan tap-in dan tap-out secara konsisten.",
      "Rute Transjabodetabek lainnya (seperti B11, B21, D11, S11, T11, dan T12) tetap bertarif maksimal Rp10.000/3 jam termasuk integrasi ke TransJakarta, MRT, dan LRT Jakarta. Sementara itu, layanan Transbandara SH1 (Rp5.000) dan SH2 (Rp15.000) tetap ditagih terpisah."
    ],
  },
  {
    id: "tarif-baru-tj-2027-pergub-31-2026",
    category: "Info Layanan",
    title: "Tarif Baru TransJakarta, Mikrotrans, & Transjabodetabek Mulai 2 Januari 2027 (Pergub DKI No. 31/2026)",
    summary:
      "BRT & Non-BRT menjadi maks Rp5.000/3 jam (bebas pindah termasuk Mikrotrans), Mikrotrans tunggal Rp2.000/3 jam, Transjabodetabek Rp10.000/3 jam, dan integrasi TJ/MRT/LRT Jakarta tetap maks Rp10.000/3 jam.",
    date: "28 Des 2026",
    source: "Pemprov DKI Jakarta · Pergub 31/2026",
    readTime: "3 mnt baca",
    body: [
      "Berdasarkan Pergub DKI Jakarta No. 31 Tahun 2026, penyesuaian tarif layanan TransJakarta resmi berlaku efektif mulai 2 Januari 2027 (setelah tarif khusus Tahun Baru Rp1 pada 1 Januari 2027).",
      "Rincian tarif baru: layanan intramoda TransJakarta BRT & Non-BRT dikenakan maksimal Rp5.000 selama 3 jam (bebas pindah antar BRT, Non-BRT, dan Mikrotrans), sedangkan Mikrotrans tunggal (tanpa pindah ke bus TJ) bertarif Rp2.000/3 jam.",
      "Layanan Transjabodetabek (seperti D11, B11, B21, S11, T11, T12, dll.) bertarif Rp10.000/3 jam dan sudah mencakup integrasi pindah ke TransJakarta, MRT Jakarta, serta LRT Jakarta. Khusus naik dan turun di Halte BRT pada rute Transjabodetabek, berlaku tarif BRT Rp5.000. Adapun tiga rute perbatasan S21 (kini 1X), S22 (kini 7X), dan D21 (kini 8P) telah direklasifikasi menjadi layanan Non-BRT bertarif maksimal Rp5.000/3 jam.",
      "Tersedia pula Tarif Berlangganan opsional per bulan bagi pengguna rutin: Rp200.000 (Intramoda TransJakarta) dan Rp400.000 (Antarmoda TJ, MRT, & LRT Jakarta). Layanan Transbandara SH1 Rp5.000 dan SH2 Rp15.000 ditagih terpisah, sementara KRL dan LRT Jabodebek juga tetap dihitung terpisah."
    ],
  },
  {
    id: "koridor-12-pemisahan-armada",
    category: "Info Layanan",
    title: "Koridor 12 TransJakarta Kini Membedakan Armada Sunter Boulevard Barat dan Pluit Penuh",
    summary:
      "Mayoritas armada Koridor 12 melayani Sunter Boulevard Barat – Penjaringan, sementara rute penuh Pluit – Tanjung Priok tetap tersedia dengan estimasi tunggu khusus.",
    date: "14 Des 2026",
    source: "Info Operasional GoTransum",
    readTime: "2 mnt baca",
    body: [
      "Di lapangan, sebagian besar bus Koridor 12 beroperasi pada lintasan Sunter Boulevard Barat – Penjaringan, bukan seluruhnya menerus hingga Pluit – Tanjung Priok.",
      "Untuk mencegah penumpang salah memperkirakan waktu tunggu, GoTransum memisahkan Koridor 12 menjadi layanan utama (12) dan varian penuh Pluit – Tj. Priok (12 Penuh) yang memiliki interval tunggu sekitar ±60 menit.",
      "Saat merencanakan perjalanan di area Jakarta Utara, cek catatan jadwal pada kartu rute sebelum naik agar tidak menunggu terlalu lama di halte."
    ],
  },
  {
    id: "syarat-tarif-integrasi-jaklingko",
    category: "Panduan",
    title: "Cara Kerja Tarif Integrasi & Intramoda 3 Jam (Pergub DKI No. 31/2026)",
    summary:
      "Perjalanan gabungan TransJakarta, Mikrotrans, MRT, dan LRT Jakarta dibatasi maksimal Rp10.000 selama 3 jam (intramoda TJ maks Rp5.000/3 jam).",
    date: "13 Des 2026",
    source: "Panduan Pengguna",
    readTime: "3 mnt baca",
    body: [
      "Sesuai Pergub DKI Jakarta No. 31 Tahun 2026 (efektif 2 Januari 2027), perjalanan intramoda TransJakarta (BRT, Non-BRT, dan Mikrotrans) dibatasi maksimal Rp5.000 selama 3 jam sejak tap pertama.",
      "Untuk gabungan minimal dua moda dari MRT Jakarta, LRT Jakarta, dan TransJakarta/Mikrotrans/Transjabodetabek dalam 180 menit, total tarif dibatasi maksimal Rp10.000.",
      "Perlu diingat bahwa KRL Commuter Line, LRT Jabodebek, dan Transbandara (SH2 Rp15.000) tetap dihitung terpisah di luar plafon integrasi ini."
    ],
  },
  {
    id: "jadwal-koridor-pagi-dan-cfd",
    category: "Info Layanan",
    title: "Kenali Rute Khusus Jam Pagi & Minggu CFD: 7R, 7T, 7U, 7F, dan 51ST",
    summary:
      "Beberapa rute TransJakarta hanya beroperasi pada jendela jam berangkat pagi hari kerja atau khusus Minggu pagi saat Hari Bebas Kendaraan Bermotor.",
    date: "12 Des 2026",
    source: "Info Operasional GoTransum",
    readTime: "2 mnt baca",
    body: [
      "Tidak semua koridor TransJakarta beroperasi seharian penuh setiap hari. Layanan khusus pagi hari kerja seperti 7R dan 7U hanya berangkat pukul 05:00–06:00, serta 7T pukul 05:00–06:15 pada hari Senin–Jumat.",
      "Untuk koridor jam sibuk seperti 7F (05:00–09:30 dan 14:00–20:30), layanan akhir pekan 9N & 13E, serta rute khusus Minggu pagi 51ST saat CFD (06:00–10:00), GoTransum otomatis menyaringnya sesuai jam berangkat dan hari yang kamu pilih.",
      "Ubah pengaturan jam berangkat dan hari di panel rute kapan saja untuk melihat rute yang benar-benar beroperasi pada waktumu."
    ],
  },
  {
    id: "skybridge-penghubung-stasiun-halte",
    category: "Info Layanan",
    title: "180 Jalur Skybridge & JPO Terhubung Langsung di Dukuh Atas, Senen, hingga CSW",
    summary:
      "Pindah moda antar-stasiun dan halte berdekatan kini dipetakan lewat jembatan penyeberangan dan terowongan resmi tanpa memutar ke jalan raya.",
    date: "11 Des 2026",
    source: "Info Jaringan",
    readTime: "2 mnt baca",
    body: [
      "Titik integrasi utama seperti kawasan Dukuh Atas (KRL Sudirman, BNI City, MRT, LRT Jabodebek, TJ BRT), Jaga Jakarta – Senen Toyota Rangga, CSW – ASEAN, serta Manggarai memiliki jembatan penghubung dan jalur pejalan kaki khusus.",
      "GoTransum memetakan 180 koneksi transfer terarah sehingga garis pindah antarmoda pada peta mengikuti jalur skybridge/JPO sebenarnya dan tidak menyarankan jalan kaki memutar lewat jalan raya kendaraan."
    ],
  },
  {
    id: "mikrotrans-gratis-feeder",
    category: "Panduan",
    title: "98 Rute Feeder JakLingko Mikrotrans Aktif: Tarif Baru Rp2.000 / 3 Jam",
    summary:
      "Gunakan angkot Mikrotrans sebagai pengumpan dari permukiman menuju halte BRT atau stasiun rel — Rp2.000/3 jam untuk perjalanan tunggal, atau cukup bayar selisih maks Rp5.000 saat lanjut ke TransJakarta.",
    date: "10 Des 2026",
    source: "Panduan Pengguna",
    readTime: "2 mnt baca",
    body: [
      "Sebanyak 98 koridor JakLingko Mikrotrans dengan ribuan titik pemberhentian kini ikut terhubung dalam perhitungan rute GoTransum — dan selalu diprioritaskan pada opsi rute termurah.",
      "Mulai 2 Januari 2027 (Pergub DKI No. 31/2026), Mikrotrans bertarif Rp2.000 untuk durasi hingga 3 jam jika dipakai tunggal, dan terintegrasi ke layanan TransJakarta BRT/Non-BRT dengan total maksimal Rp5.000/3 jam. Penumpang tetap wajib melakukan tap masuk dan tap keluar menggunakan kartu uang elektronik."
    ],
  },
];
