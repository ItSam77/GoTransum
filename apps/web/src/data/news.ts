export type NewsCategory = "Info Layanan" | "Panduan" | "Berita Terkini";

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
    id: "koridor-12-pemisahan-armada",
    category: "Info Layanan",
    title: "Koridor 12 TransJakarta Kini Membedakan Armada Sunter Boulevard Barat dan Pluit Penuh",
    summary:
      "Mayoritas armada Koridor 12 melayani Sunter Boulevard Barat – Penjaringan, sementara rute penuh Pluit – Tanjung Priok tetap tersedia dengan estimasi tunggu khusus.",
    date: "14 Des 2026",
    source: "Info Operasional GoTransit",
    readTime: "2 mnt baca",
    featured: true,
    body: [
      "Di lapangan, sebagian besar bus Koridor 12 beroperasi pada lintasan Sunter Boulevard Barat – Penjaringan, bukan seluruhnya menerus hingga Pluit – Tanjung Priok.",
      "Untuk mencegah penumpang salah memperkirakan waktu tunggu, GoTransit memisahkan Koridor 12 menjadi layanan utama (12) dan varian penuh Pluit – Tj. Priok (12 Penuh) yang memiliki interval tunggu sekitar ±60 menit.",
      "Saat merencanakan perjalanan di area Jakarta Utara, cek catatan jadwal pada kartu rute sebelum naik agar tidak menunggu terlalu lama di halte."
    ],
  },
  {
    id: "syarat-tarif-integrasi-jaklingko",
    category: "Panduan",
    title: "Syarat Wajib Tarif Integrasi JakLingko Maksimal Rp10.000: Tap-Out di Halte BRT Besar",
    summary:
      "Kombinasi minimal dua moda (MRT, LRT Jakarta, dan TransJakarta) mendapat plafon Rp10.000 dalam 180 menit, namun tidak berlaku jika turun di Bus Stop Non-BRT.",
    date: "13 Des 2026",
    source: "Panduan Pengguna",
    readTime: "3 mnt baca",
    body: [
      "Berdasarkan Kepgub DKI Jakarta No. 733 Tahun 2022, perjalanan gabungan minimal dua moda dari MRT Jakarta, LRT Jakarta, dan TransJakarta dihitung dengan rumus Rp2.500 + Rp250/km hingga maksimal Rp10.000 selama durasi total tidak melebihi 180 menit.",
      "Hal yang sering membuat tarif integrasi hangus adalah turun atau tap-out dari layanan TransJakarta di Bus Stop Non-BRT (pinggir jalan). Agar potongan integrasi aktif otomatis, segmen TransJakarta wajib berakhir di Halte BRT besar.",
      "Perlu diingat juga bahwa KRL Commuter Line dan LRT Jabodebek masih menggunakan tarif masing-masing di luar skema plafon JakLingko ini, sedangkan JakLingko Mikrotrans bertarif Rp0 dan tidak memblokir integrasi."
    ],
  },
  {
    id: "jadwal-koridor-pagi-dan-cfd",
    category: "Info Layanan",
    title: "Kenali Rute Khusus Jam Pagi & Minggu CFD: 7R, 7T, 7U, 7F, dan 51ST",
    summary:
      "Beberapa rute TransJakarta hanya beroperasi pada jendela jam berangkat pagi hari kerja atau khusus Minggu pagi saat Hari Bebas Kendaraan Bermotor.",
    date: "12 Des 2026",
    source: "Info Operasional GoTransit",
    readTime: "2 mnt baca",
    body: [
      "Tidak semua koridor TransJakarta beroperasi seharian penuh setiap hari. Layanan khusus pagi hari kerja seperti 7R dan 7U hanya berangkat pukul 05:00–06:00, serta 7T pukul 05:00–06:15 pada hari Senin–Jumat.",
      "Untuk koridor jam sibuk seperti 7F (05:00–09:30 dan 14:00–20:30), layanan akhir pekan 9N & 13E, serta rute khusus Minggu pagi 51ST saat CFD (06:00–10:00), GoTransit otomatis menyaringnya sesuai jam berangkat dan hari yang kamu pilih.",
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
      "GoTransit memetakan 180 koneksi transfer terarah sehingga garis pindah antarmoda pada peta mengikuti jalur skybridge/JPO sebenarnya dan tidak menyarankan jalan kaki memutar lewat jalan raya kendaraan."
    ],
  },
  {
    id: "mikrotrans-gratis-feeder",
    category: "Panduan",
    title: "98 Rute Feeder JakLingko Mikrotrans Aktif: Tarif Rp0 dengan Tap Kartu Uang Elektronik",
    summary:
      "Gunakan angkot Mikrotrans sebagai pengumpan gratis dari permukiman menuju halte BRT atau stasiun rel terdekat sebelum berpindah ke moda utama.",
    date: "10 Des 2026",
    source: "Panduan Pengguna",
    readTime: "2 mnt baca",
    body: [
      "Sebanyak 98 koridor JakLingko Mikrotrans dengan ribuan titik pemberhentian kini ikut terhubung dalam perhitungan rute GoTransit — dan selalu diprioritaskan pada opsi rute termurah.",
      "Meskipun bertarif Rp0, penumpang tetap wajib melakukan tap masuk dan tap keluar menggunakan kartu uang elektronik (e-money, Flazz, TapCash, Brizzi, atau JakCard) di mesin pembaca dalam armada."
    ],
  },
];
