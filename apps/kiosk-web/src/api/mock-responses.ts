const answers: Array<[RegExp, string]> = [
  [
    /tabungan|rekening/i,
    'Untuk kebutuhan menabung, Bank Nusantara menyediakan rekening simulasi dengan pilihan transaksi harian dan tabungan berjangka. Persyaratan pembukaan rekening pada demo ini: identitas diri yang berlaku dan data kontak. Informasi ini bersifat simulasi, bukan ketentuan resmi bank.',
  ],
  [
    /debit|kartu/i,
    'Kartu debit simulasi dapat digunakan untuk transaksi di mesin ATM dan pembayaran pada merchant yang menerima jaringan kartu terkait. Jaga PIN Anda dan jangan membagikannya. Informasi ini hanya materi demonstrasi.',
  ],
  [
    /kredit|pembiayaan|pinjaman/i,
    'Informasi kredit dan pembiayaan pada demo ini mencakup gambaran umum pilihan tenor, cicilan, dan dokumen pengajuan. Persetujuan kredit memerlukan penilaian resmi oleh bank. Jawaban ini bukan penawaran atau keputusan kredit.',
  ],
  [
    /cabang|jam operasional|lokasi/i,
    'Sebagai contoh demo, cabang Bank Nusantara beroperasi pada hari kerja pukul 08.00–15.00 waktu setempat. Jam dan lokasi aktual dapat berbeda. Silakan verifikasi melalui kanal resmi bank.',
  ],
];

export function createMockResponse(question: string): string {
  return (
    answers.find(([pattern]) => pattern.test(question))?.[1] ??
    'Saya dapat membantu menjelaskan informasi umum tentang tabungan, kartu debit, kredit, pembiayaan, dan layanan cabang. Jawaban dalam demo ini bersifat simulasi dan bukan informasi resmi bank.'
  );
}
