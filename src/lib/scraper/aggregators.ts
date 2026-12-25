// Resmi sayfası okunamayan operatörler için karşılaştırma siteleri.
// Buradan gelen fiyatlar her zaman "doğrulanmamış" sayılır.
import type { ChargeType, Price } from "./sources";

export const DOVIZ_URL = "https://www.doviz.com/ev-sarj-fiyatlari";
export const CHEAPSARJ_URL = "https://cheapsarj.com";

const FRESH_DAYS = 30;

export interface AggregatorRecord {
  prices: Partial<Record<ChargeType, Price>>;
  asOf: Date;
  source: "doviz.com" | "cheapsarj.com";
  url: string;
}

export type AggregatorTable = Map<string, AggregatorRecord>;

// Resmi fiyatı okunamayan operatörler. Aytemiz, Eşarj altyapısını kullanır.
export const AGGREGATOR_SLUGS: Record<string, string> = {
  esarj: "esarj",
  aytemiz: "esarj",
  voltrun: "voltrun",
  astor: "astor",
  sarjon: "sarjon",
  "shell-recharge": "shell-recharge",
  borenco: "borenco",
  tesla: "tesla",
  ayhan: "ayhan",
};

// Sitelerdeki adı bizdeki slug'dan farklı olanlar
const ALIASES: Record<string, string> = {
  astorsarj: "astor",
  "5sarjborusanenbw": "borenco",
  teslasupercharger: "tesla",
  aostechnology: "ayhan",
  petrolofisiepower: "e-pow",
  watmobilite: "wat",
};

function toSlug(name: string): string {
  const key = name
    .toLocaleLowerCase("tr-TR")
    .replace(/ş/g, "s")
    .replace(/ç/g, "c")
    .replace(/ğ/g, "g")
    .replace(/ı/g, "i")
    .replace(/ö/g, "o")
    .replace(/ü/g, "u")
    .replace(/[^a-z0-9]/g, "");
  return ALIASES[key] ?? (key === "shellrecharge" ? "shell-recharge" : key);
}

function toPrice(cell: string): Price | null {
  const values = [...cell.matchAll(/(?<![\d.])\d{1,2},\d{2}/g)].map((m) => parseFloat(m[0].replace(",", ".")));
  if (values.length === 0) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  return { min, max: max === min ? null : max };
}

// doviz.com sütunları: Operatör | DC | AC | Tarih (gg.aa.yyyy)
export function parseDoviz(html: string): AggregatorTable {
  const table: AggregatorTable = new Map();
  for (const [row] of html.matchAll(/<tr>[\s\S]*?<\/tr>/g)) {
    const name = row.match(/<span class="ml-8">([^<]+)<\/span>/)?.[1];
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1]);
    const date = cells[3]?.match(/(\d{2})\.(\d{2})\.(\d{4})/);
    if (!name || !date) continue;
    const prices: AggregatorRecord["prices"] = {};
    const dc = toPrice(cells[1]);
    const ac = toPrice(cells[2]);
    if (ac) prices.AC = ac;
    if (dc) prices.DC = dc;
    const asOf = new Date(`${date[3]}-${date[2]}-${date[1]}T12:00:00+03:00`);
    table.set(toSlug(name), { prices, asOf, source: "doviz.com", url: DOVIZ_URL });
  }
  return table;
}

export function parseCheapsarj(html: string, now = new Date()): AggregatorTable {
  const table: AggregatorTable = new Map();
  for (const [, name, row] of html.matchAll(/<tr data-name="([^"]+)">([\s\S]*?)<\/tr>/g)) {
    const cell = row.match(/data-label="(AC|DC)">([\s\S]*?)<\/td>/);
    if (!cell) continue;
    const price = toPrice([...cell[2].matchAll(/<strong>([^<]*)<\/strong>/g)].map((m) => m[1]).join(" "));
    if (!price) continue;
    const slug = toSlug(name);
    const record = table.get(slug) ?? { prices: {}, asOf: now, source: "cheapsarj.com" as const, url: CHEAPSARJ_URL };
    record.prices[cell[1] as ChargeType] = price;
    table.set(slug, record);
  }
  return table;
}

// Güncel doviz.com kaydı > cheapsarj.com > eski doviz.com kaydı (kendi tarihiyle)
export function pickRecord(
  slug: string,
  doviz: AggregatorTable,
  cheapsarj: AggregatorTable,
  now = new Date()
): AggregatorRecord | null {
  const d = doviz.get(slug);
  if (d && now.getTime() - d.asOf.getTime() <= FRESH_DAYS * 86_400_000) return d;
  return cheapsarj.get(slug) ?? d ?? null;
}
