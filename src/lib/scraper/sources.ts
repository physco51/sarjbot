// Operatörlerin resmi fiyat sayfaları. Her desen, sayfanın görünen metninde eşleşir;
// yakalanan tüm sayıların en küçüğü/en büyüğü fiyat aralığı olur. Eşleşme yoksa fiyat
// güncellenmez (sayfa tasarımı değişmiş demektir).
export type ChargeType = "AC" | "DC" | "HPC";

export interface Price {
  min: number;
  max: number | null;
}

export interface PriceSource {
  slug: string;
  url: string;
  patterns: Partial<Record<ChargeType, RegExp>>;
  // Sabit desenle okunamayan sayfalar (ör. istasyon tabloları) için.
  parse?: (html: string) => Partial<Record<ChargeType, Price>>;
  // Resmi sayfa başka kaynaklarla çelişiyorsa false: fiyat "doğrulanmamış" kalır.
  verified?: boolean;
}

const N = String.raw`(\d{1,2}(?:[.,]\d{1,2})?)`;

// "N" yazan yerler sayı yakalar, boşluklar isteğe bağlıdır.
function re(pattern: string): RegExp {
  return new RegExp(pattern.replace(/N/g, N).replace(/ /g, String.raw`\s*`), "u");
}

function source(slug: string, url: string, AC: string, DC: string, HPC?: string): PriceSource {
  return { slug, url, patterns: { AC: re(AC), DC: re(DC), ...(HPC ? { HPC: re(HPC) } : {}) } };
}

function range(values: number[]): Price | null {
  if (values.length === 0) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  return { min, max: max === min ? null : max };
}

// Uşarj fiyatı istasyon bazlı: yalnızca halka açık istasyonların en düşük/en yüksek değeri alınır.
// Sütunlar: Lokasyon | Kullanım Durumu | İl | AC | DC | İşgaliye
function parseUsarj(html: string): Partial<Record<ChargeType, Price>> {
  const ac: number[] = [];
  const dc: number[] = [];
  for (const [row] of html.matchAll(/<tr[\s\S]*?<\/tr>/g)) {
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1].replace(/<[^>]+>/g, "").trim());
    if (cells.length < 5 || cells[1] !== "Halka Açık") continue;
    for (const [list, cell] of [[ac, cells[3]], [dc, cells[4]]] as const) {
      const value = parseFloat(cell.replace(",", "."));
      if (value > 0) list.push(value);
    }
  }
  const result: Partial<Record<ChargeType, Price>> = {};
  const acRange = range(ac);
  const dcRange = range(dc);
  if (acRange) result.AC = acRange;
  if (dcRange) result.DC = dcRange;
  return result;
}

export const PRICE_SOURCES: PriceSource[] = [
  source("360-enerji", "https://sarj.360enerji.com.tr/",
    String.raw`AC-1 [^₺]*₺ N /kWh AC-2 [^₺]*₺ N /kWh`, String.raw`DC 60-180 [^₺]*₺ N /kWh`),
  source("aksa-sarj", "https://www.aksasarj.com.tr/tr/ucretler", "AC N - N TL / kWh", "DC N - N TL / kWh"),
  source("arsima", "https://www.arsimaenerji.com/tarifeler.html", "Tarife: ACK N TL", "Tarife: DCK1 N TL"),
  source("arsima-sarj", "https://www.arsimaenerji.com/tarifeler.html", "Tarife: ACK N TL", "Tarife: DCK1 N TL"),
  source("beefull", "https://beefull.com/tarifeler/elektrikli-arac-tarifesi/",
    "AC SOKET TARİFESİ Fiyat / Birim N TL", "DC SOKET TARİFESİ Fiyat / Birim N TL"),
  source("bladeco", "https://www.bladeco.com.tr/tarifeler/", "AC şarj: N ₺", "DC hızlı şarj: N ₺"),
  source("cw-enerji", "https://cv-charging.com/en/electric-vehicle-charging-tariffs",
    "AC Car Charger 22kW N TL", "DC Car Charger 60kW N TL"),
  source("d-charge", "https://dcharge.com.tr/tarifeler", "Tüm AC Soketler N TL", "Tüm DC Soketler N TL"),
  source("e-pow", "https://www.petrolofisi.com.tr/urun-ve-hizmetler/e-power",
    "AC Tip 2 Soketler N TL", "DC Tip CCS Soketler N TL"),
  source("ecobox", "https://www.ecoboxsarj.com/tarifeler",
    String.raw`N TL/kWh AC \(22\)`, "N TL/kWh DC SOKET"),
  source("elaris", "https://elaris.com.tr/elaris-tarife/",
    String.raw`AC Socket N ₺ AC-21[\s\S]{0,200}?AC Socket N ₺ AC-22`, "DC Socket N ₺"),
  source("ev-bee", "https://www.ev-bee.com/sabit-sarj-istasyonlari-fiyat-listesi",
    "AC Soket Fiyat / Birim N TL", "DC Soket Fiyat / Birim N TL"),
  source("everstart", "https://www.mig-go.com", "AC Tarife N ₺", "DC Tarife N ₺"),
  source("fortis", "https://www.fortissarj.com/tr/",
    String.raw`AC TİP 2 SOKET \| 11-22 KW N ₺`, String.raw`DC HP CCS SOKET \| 120-180 KW N ₺`),
  source("hizzlan", "https://hizzlan.com/en/pricing-and-plans", "AC Socket: N TL", "DC Socket: N TL"),
  source("ispirli", "https://www.ispirlisarj.com/tarifeler/",
    "FİYAT / BİRİM AC N TL / kWh", "FİYAT /BİRİM DC N TL / kWh"),
  source("k-sarj", "https://ksarj.com/fiyatlandirma", "AC Soket Tarifesi ₺ N", "DC Soket Tarifesi ₺ N"),
  source("lumhouse", "https://lumicle.com.tr/", "AC Şarj Tarifesi N ₺", "DC Şarj Tarifesi N ₺"),
  source("monokon", "https://www.monokonev.com/Price",
    "AC Hızlı Şarj Birim Fiyat : N TL", "DC Hızlı Şarj Birim Fiyat : N TL"),
  source("mycharge", "https://mycharge.com.tr/tarifeler/", "AC şarj N ₺", "DC hızlı şarj N ₺"),
  source("neva-charge", "https://www.nevasarj.com/pages/ourstations/car-charger-ac-dc-kwh-price-tariff.html",
    "AC Sockets up to 22 kW N TL", "DC Sockets up to 240 kW N TL"),
  source("oncharge", "https://oncharge.com.tr/fiyatlar", "AC şarj N TL/kWh 22 kW", "DC hızlı şarj N TL/kWh 40 kW"),
  source("onizsarj", "https://onizsarj.com/fiyat-tarifesi/", "AC Şarj N TL", "DC Şarj N TL"),
  source("oto-jet", "https://oto-jet.com.tr/fiyatlarimiz.html", "AC Tarife ₺ N", "DC Tarife ₺ N"),
  { ...source("powersarj", "https://powersarj.com/fiyatlandirma",
    "AC Şarj Tarifesi [^₺]{0,40}₺ N", "DC Şarj Tarifesi [^₺]{0,40}₺ N"), verified: false },
  source("q-charge", "https://qcharge.io/en/prices/",
    String.raw`AC Tüm AC Soketler \(Güç Bağımsız\) N ₺`, "DC 150 kW ve altı N ₺", "DC 150 kW ve Üstü N ₺"),
  source("rhg-enerturk", "https://www.enerturk.com/en/charge/membership-tariffs",
    "AC - 1 socket types N TL / kWh AC - 2 socket types N TL", "DC socket types N TL"),
  source("sepascharge", "https://sepascharge.com/sarj-ucretleri",
    String.raw`Fiyat N TL / kWh \d{1,2}[.,]\d{1,2} TL`, String.raw`Fiyat \d{1,2}[.,]\d{1,2} TL / kWh N TL`),
  source("smart-solargize", "https://solargize.com.tr/fiyatlar/", "AC Tip 2 Soketler N TL", "DC Tip 2 Soketler N TL"),
  source("toger", "https://toger.co/pricing",
    String.raw`AC Sarj AC şarj [^₺]*₺ N`, String.raw`DC Sarj DC şarj [^₺]*₺ N`),
  source("trugo", "https://www.trugo.com.tr/price",
    "AC cihazlar için 1 kWh ücreti N TL", "DC cihazlar için 1 kWh ücreti N TL - N TL"),
  source("tt-ventures", "https://e4sarj.com.tr/",
    String.raw`AC Şarj En düşük: (\d{1,2} ?,\d{2}) TL En yüksek: (\d{1,2} ?,\d{2}) TL`,
    String.raw`DC Şarj En düşük: (\d{1,2} ?,\d{2}) TL En yüksek: (\d{1,2} ?,\d{2}) TL`),
  source("tuncmatik", "https://tuncmatikcharge.com/fiyatlar/", "AC Soket Tarifesi N ₺", "DC Soket Tarifesi N ₺"),
  source("turksarj", "https://turksarj.com.tr/ucretlendirme/",
    "AC / 22 kW'a kadar N TRY", "DC / 60 kW ve üzeri N TRY"),
  source("volti", "https://volti.com/elektrikli-arac-sarj-fiyatlari/",
    "AC Şarj Ücreti: N TL", "DC Şarj Ücreti: 60-120 kwh: N TL / kWh 180 kwh: N TL"),
  source("wat", "https://www.watmobilite.com/cozumler/kamusal-alanlar", "AC: N - N ₺", "DC: N - N ₺"),
  source("zeplin", "https://www.zeplinenerji.com/", "AC Soketler = N TL", "DC Soketler = N TL"),
  source("zes", "https://zes.net/fiyatlar-tr",
    "AC N ₺ / kWh DC-1", String.raw`DC-1 DC-2 N ₺ / kWh`,
    String.raw`DC-1 DC-2 \d{1,2}[.,]\d{1,2} ₺ / kWh - N ₺`),
  source("gsm-charge", "https://www.gsmcharge.com.tr/",
    "AC şarj istasyonlarında geçerli tarife N TL", "DC hızlı şarj istasyonlarında geçerli tarife N TL"),
  source("dicle-kok", "https://otopriz.com.tr/uyelik-ve-tarifeler",
    "Tüm AC Type 2 Soketler FİYAT/BİRİM N – N TL", "Tüm DC CCS Soketler FİYAT/BİRİM N – N TL"),
  // otowatt.com.tr güvenlik duvarı otomatik istekleri reddediyor; elle güncellenir.
  source("kofteci-yusuf", "https://kofteciyusufsarj.com/fiyat",
    "AC Soketli Tarifesi TÜKETİM FİYAT / BİRİM N TL", "DC Soketli Tarifesi TÜKETİM FİYAT / BİRİM N TL"),
  source("ecoconnect", "https://econ.net.tr/fiyat-tarifeleri", "AC - Şarj Tarifesi N ₺", "DC - Şarj Tarifesi N ₺"),
  source("magicline", "https://www.magiclinesarj.com/", "AC Şarj N ₺ / kWh", "DC Hızlı Şarj N ₺ / kWh"),
  // Sharz.net, Ovolt çatısına geçti; güncel tarife Ovolt sitesinde.
  source("sharz", "https://www.ovolt.com.tr/tarifeler",
    String.raw`AC Tarife \( ?TL/kWh ?\) N`, String.raw`DC Tarife \( ?TL/kWh ?\) N - N`),
  { slug: "u-sarj", url: "https://usarj.com.tr/fiyat-tarifesi", patterns: {}, parse: parseUsarj },
];

export function extractPrice(text: string, pattern: RegExp): { min: number; max: number | null } | null {
  const match = text.replace(/\s+/g, " ").match(pattern);
  if (!match) return null;
  const values = match.slice(1).map((v) => parseFloat(v.replace(/\s/g, "").replace(",", ".")));
  const min = Math.min(...values);
  const max = Math.max(...values);
  return { min, max: max === min ? null : max };
}
