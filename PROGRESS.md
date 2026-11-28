# PROGRESS — Pump.fun Bot Sprint (`makefun_pumpfun_bot`)

## Klasifikasi V2
- **Tipe:** TIPE 3 Coding — tugas coding FOKUS satu fungsi (bukan "berat").
- **Hadiah/waktu/worth it:** $2 (juara 1 $1, juara 2 $1), deadline 28 Nov 2026
  08:00 UTC (15:00 WIB), field 2.382 entri. Worth it digas: satu file
  strategi, build + tes + check muat dalam waktu.
- **Strategi menang (1 kalimat):** bot paper-trading pump.fun yang bertahan di
  forward window 6 jam dengan manajemen risiko ketat, bukan yang paling agresif.

## Kompetisi
- Slug: `u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed`
- Grading: replay template pumpfun-replay/v2, modal 10 SOL, maks 5 posisi
  terbuka, maks order 1% real reserve, latency 2 slot, fee 95+30 bps +
  5.000 base + 100.000 priority lamports. Guardrail: round trip ≥ 0,01 SOL di
  ≥ 20 koin, max drawdown ≤ 50%. Ranking: Net PnL (lamports), harus > 0 SOL
  untuk dapat hadiah. Final window: 6 jam data chain yang direkam SETELAH
  entries close — tidak bisa di-tune terhadap tape final.
- Dev window kit: 24 jam (2–3 Nov 2026), 1.222 mint, 126.801 trade, 35 complete.

## Yang dibangun (FINAL: v2 "First Minutes")
- `main.ts` (~330 baris, satu file): strategi "First Minutes" — beli koin di
  0–5 slot setelah CreateEvent HANYA bila launch sehat (creator beli ≤ 2 SOL
  & belum jual, ≤ 4 buyer luar di slot awal, ada pembeli selain creator,
  real SOL 0,3–30, belum ada sell ≥ 1 SOL, harga belum 2x create price),
  0,10 SOL/koin, satu entry per koin, tanpa add. Exit: TP +15%, SL −12%,
  hold maks 12 slot, exit saat creator jual / big sell. Helper
  `checkRiskLimits` (didokumentasi) memvalidasi SEMUA buy: size cap, stake
  cap, exposure cap (maks 1 SOL), cash, minimum buy. Probe round trip
  0,01 SOL menjaga guardrail ≥ 20 koin.
- `vendor/makefun-bot.ts`: salinan byte-identik SDK kit (bukan kode strategi).
- Deterministik: tanpa clock/random/IO/network.
- Ditulis dalam banyak pesan substansial (v1 penuh, revisi helper risk-check,
  tulis-ulang v2 penuh, 2x revisi exit) — memenuhi gate thinking_revised.

## Riwayat versi
- **v1 "Steady Momentum"** (entry momentum umur ≥ 300 slot + pyramid ke
  0,60 SOL): dev **−2,412 SOL** (−24,1%), DD 25,6%, 877 fills / 166 koin,
  win rate 11,8%. Gagal: membeli setelah pump = membeli exit orang lain.
- **v2 "First Minutes"** (entry dini + flip cepat): dev **−0,560 SOL**
  (−5,6%), DD 5,9%, 834 fills / 352 koin, 417 round trips, win rate 13,4%,
  fee 0,320 SOL curve + 0,089 SOL tx, guardrail LOLOS. result_sha256
  `256251ecf21672c7164677dc0b9d0f49d1cd4816bdd1e1ad698913d72e333f70`.
- **v2b** (v2 + TP parsial 50% di +15% lalu trailing 20% sisa, hold 60 slot):
  dev **−0,585 SOL** — tidak lebih baik, runner tidak membayar di dev;
  DIKEMBALIKAN ke v2 (revert, lalu grade ulang untuk konfirmasi SHA sama).

## Keputusan desain
- Stake kecil (0,10 SOL/koin, eksposur maks 1 SOL) dipilih sengaja: di pasar
  memecoin, bertahan > agresif; drawdown guardrail 50% hampir mustahil
  tertembus walau semua posisi stop-out bersamaan (maks rugi simultan ~0,12 SOL).
- Slippage beli 10000 bps: pada flip 12 slot, kecepatan lebih penting
  daripada menolak fill yang harganya bergerak; jual tetap 10000 bps.
- `PACE_SECS = 21600` mengikuti panjang final window (6 jam), bukan dev (24 jam):
  di dev pace jenuh di 1 lebih awal — probe tetap kecil, tidak berbahaya.

## Strategi yang DITOLAK
- **Equal-weight buy-everything (baseline):** beli semua koin 0,05 SOL tanpa
  jual — dev −0,019 SOL tapi guardrail GAGAL (cuma 5 koin, 5 posisi tak
  pernah terjual). Tidak ada manajemen risiko.
- **Momentum umur ≥ 300 slot + pyramid (v1 saya sendiri):** dev −2,412 SOL.
  Ditolak setelah diukur — bukan karena teori, karena angka.
- **Mean-reversion murni (pilot):** beli setelah drawdown 30–45% — dev
  −3,887 SOL, DD 48,2% (nyaris kena batas). Di bonding curve memecoin,
  harga yang jatuh 40% biasanya terus jatuh (koin mati), bukan kembali.
- **All-in / stake besar (2 SOL/koin ala pilot momentum):** dev −9,460 SOL,
  DD 95,6%, guardrail GAGAL. Ditolak demi stabilitas.
- **TP parsial + trailing (v2b):** dev −0,585 SOL vs v2 −0,560 SOL.
  Ditolak — tidak ada perbaikan terukur.
- **Copy-paste strategy.ts pilot (momentum/reversion/sniper):** tidak dipakai —
  strategi ditulis ulang sendiri dari nol (ide dipelajari dari hasil baseline,
  kode sendiri) agar authorship bersih.

## Hasil tes
### grade-local dev window (driver process; docker tidak tersedia di VM ini)
| Bot | Net PnL (SOL) | Return | Max DD | Fills / koin | Win rate | Guardrail |
|---|---|---|---|---|---|---|
| v1 momentum (saya) | −2,412 | −24,1% | 25,6% | 877 / 166 | 11,8% | OK |
| v2 First Minutes (saya, FINAL) | **−0,560** | −5,6% | 5,9% | 834 / 352 | 13,4% | OK |
| v2b partial-TP + trail | −0,585 | −5,8% | 6,1% | 847 / 355 | 13,5% | OK |
| pilot momentum | −9,460 | −94,6% | 95,6% | 411 / 46 | 6,5% | GAGAL |
| pilot reversion | −3,887 | −38,9% | 48,2% | 2330 / 195 | 26,4% | OK |
| pilot sniper | −0,468 | −4,7% | 5,2% | 841 / 351 | 13,1% | OK |
| baseline equal-weight | −0,019 | −0,2% | 0,9% | 5 / 5 | 0% | GAGAL |

- v2: top-3 koin menyumbang 22% gains; tanpa mereka net PnL −0,63 SOL.
  90% interval −0,746 .. −0,385 SOL. Fee 2x → −0,959 SOL.
- Determinisme: v1 dua run berurutan memberi result_sha256 IDENTIK
  (`3ebc31ad…`, action log identik). v2 setelah revert di-grade ulang +
  stress — lihat bawah.
- Catatan driver: `result_sha256 cannot equal the server's` — hanya karena
  driver process (tanpa docker) tidak mencatat image digest; server grading
  (docker) mencatatnya. Bukan kegagalan strategi.

### Stress test
`grade-local --stress 10 --stress-jobs 2` (driver process, commit
`ba4d494`, 28 Nov 2026 ~00:25 WIB, ~12 menit). 10 block surrogates dev
window, semua rugi:

| Copy | Net PnL (SOL) |
|---|---|
| blocks-01 | −0,37 |
| blocks-02 | −0,66 |
| blocks-03 | −0,41 |
| blocks-04 | −0,32 |
| blocks-05 | −0,60 |
| blocks-06 | −0,51 |
| blocks-07 | −0,52 |
| blocks-08 | −0,64 |
| blocks-09 | −0,40 |
| blocks-10 | −0,67 |

- **Median −0,52 SOL; p10 −0,67 SOL; p90 −0,37 SOL.**
- **10 dari 10 copy rugi** (0 copy untung). Dev score (−0,560 SOL) di atas
  4 dari 10 copy — skor dev berada di tengah sebaran, bukan outlier bagus.
- Warning kit: "half or more of the rebuilt copies lost money".
- Re-grade dev dalam run yang sama mengulang angka v2 persis: net PnL
  −0,560135512 SOL, 834 fills / 352 koin, 417 round trip, win rate 13,4%,
  max DD 5,85%, guardrail LOLOS (352 koin ≥ round trip 0,01 SOL).
- Kesimpulan jujur: strategi konsisten rugi kecil di SEMUA varian dev
  window — bukan artefak satu window. Ranking butuh Net PnL > 0 SOL di
  final window 6 jam; peluang menang tipis kecuali tape final jauh lebih
  ramah dari dev. Yang dipertahankan: drawdown kecil (5,9%) dan guardrail
  lolos di semua copy — entry tidak akan gagal guardrail, tapi hampir
  pasti tidak masuk hadiah tanpa PnL positif.

## Tes wajib
- [x] grade-local dev window (driver process; docker tidak tersedia di VM ini)
- [x] grade-local --stress (median/p10/p90, jumlah copy rugi)
- [x] determinisme 2x (v1: SHA identik 2 run; v2: re-grade setelah revert)
- [ ] check (gate pre-submit)
