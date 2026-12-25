import { db } from "../db";
import { operators, prices, priceHistory, scrapeLogs } from "../db/schema";
import { eq, and } from "drizzle-orm";
import { isPlausiblePrice } from "./utils";
import { PRICE_SOURCES, extractPrice, type ChargeType } from "./sources";
import {
  AGGREGATOR_SLUGS,
  CHEAPSARJ_URL,
  DOVIZ_URL,
  parseCheapsarj,
  parseDoviz,
  pickRecord,
  type AggregatorTable,
} from "./aggregators";
import * as cheerio from "cheerio";

interface ScrapedPrice {
  slug: string;
  chargeType: ChargeType;
  priceMin: number;
  priceMax: number | null;
  source: string;
  sourceUrl: string;
  isVerified: boolean;
  asOf: Date;
}

async function fetchHtml(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7",
      },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

// Visible page text only (script/style contents produce bogus numbers)
function pageText(html: string): string {
  const $ = cheerio.load(html);
  $("script,style,noscript").remove();
  return $.text().replace(/\s+/g, " ");
}

// One scraper per official price page (see sources.ts)
const operatorScrapers = PRICE_SOURCES.map(({ slug, url, patterns, parse, verified = true }) => ({
  name: slug,
  fn: async (): Promise<ScrapedPrice[]> => {
    const html = await fetchHtml(url);
    if (!html) throw new Error("sayfaya erisilemedi");
    const source = new URL(url).hostname.replace(/^www\./, "");
    const found = parse ? parse(html) : {};
    if (!parse) {
      const text = pageText(html);
      for (const [chargeType, pattern] of Object.entries(patterns) as [ChargeType, RegExp][]) {
        const price = extractPrice(text, pattern);
        if (!price) throw new Error(`${chargeType} fiyati bulunamadi`);
        found[chargeType] = price;
      }
    }
    const results = (Object.keys(found) as ChargeType[]).map((chargeType) => ({
      slug,
      chargeType,
      priceMin: found[chargeType]!.min,
      priceMax: found[chargeType]!.max,
      source,
      sourceUrl: url,
      isVerified: verified,
      asOf: new Date(),
    }));
    if (results.length === 0) throw new Error("fiyat bulunamadi");
    return results;
  },
}));

async function fetchAggregators(errors: string[]): Promise<[AggregatorTable, AggregatorTable]> {
  const [doviz, cheapsarj] = await Promise.all([fetchHtml(DOVIZ_URL), fetchHtml(CHEAPSARJ_URL)]);
  const tables: [AggregatorTable, AggregatorTable] = [
    doviz ? parseDoviz(doviz) : new Map(),
    cheapsarj ? parseCheapsarj(cheapsarj) : new Map(),
  ];
  if (tables[0].size === 0) errors.push("doviz.com okunamadi");
  if (tables[1].size === 0) errors.push("cheapsarj.com okunamadi");
  return tables;
}

export async function runScraping(): Promise<{
  success: boolean;
  operatorsUpdated: number;
  message: string;
}> {
  const startedAt = new Date();
  const allScraped: ScrapedPrice[] = [];
  const errors: string[] = [];
  const successes: string[] = [];

  // Run all operator scrapers in parallel
  const results = await Promise.allSettled(
    operatorScrapers.map(async (scraper) => {
      try {
        const prices = await scraper.fn();
        return { name: scraper.name, prices };
      } catch (e) {
        throw new Error(`${scraper.name}: ${e instanceof Error ? e.message : "Unknown"}`);
      }
    })
  );

  for (const result of results) {
    if (result.status === "fulfilled") {
      if (result.value.prices.length > 0) {
        allScraped.push(...result.value.prices);
        successes.push(result.value.name);
      }
    } else {
      errors.push(result.reason?.message || "Unknown error");
    }
  }

  const [doviz, cheapsarj] = await fetchAggregators(errors);

  // Resmi fiyat karsilastirma sitelerinden %5'ten fazla sapiyorsa uyar (sayfa eskimis olabilir)
  const warnings: string[] = [];
  for (const sp of allScraped) {
    const other = pickRecord(sp.slug, doviz, cheapsarj)?.prices[sp.chargeType];
    if (other && Math.abs(other.min - sp.priceMin) / sp.priceMin > 0.05) {
      warnings.push(`${sp.slug} ${sp.chargeType}: resmi ${sp.priceMin}, karsilastirma sitesi ${other.min}`);
    }
  }

  // Resmi sayfasi okunamayan operatorler
  for (const [slug, key] of Object.entries(AGGREGATOR_SLUGS)) {
    const record = pickRecord(key, doviz, cheapsarj);
    if (!record) {
      errors.push(`${slug}: karsilastirma sitelerinde bulunamadi`);
      continue;
    }
    for (const [chargeType, price] of Object.entries(record.prices)) {
      allScraped.push({
        slug,
        chargeType: chargeType as ChargeType,
        priceMin: price.min,
        priceMax: price.max,
        source: record.source,
        sourceUrl: record.url,
        isVerified: false,
        asOf: record.asOf,
      });
    }
    successes.push(slug);
  }

  // Update database
  let updatedCount = 0;
  const allOps = db.select().from(operators).all();
  const slugToId = new Map(allOps.map((o) => [o.slug, o.id]));

  // Operators whose AC/DC/HPC values are all identical almost certainly hit a
  // regex that matched the same number three times -> treat as extraction failure.
  const bySlug = new Map<string, ScrapedPrice[]>();
  for (const sp of allScraped) bySlug.set(sp.slug, [...(bySlug.get(sp.slug) ?? []), sp]);
  const rejectedSlugs = new Set<string>();
  for (const [slug, list] of bySlug) {
    if (list.length > 1 && new Set(list.map((l) => `${l.priceMin}-${l.priceMax}`)).size === 1) {
      rejectedSlugs.add(slug);
      errors.push(`${slug}: tum tipler ayni fiyat (${list[0].priceMin}), parse hatasi sanildi, atlandi`);
    }
  }

  for (const sp of allScraped) {
    const opId = slugToId.get(sp.slug);
    if (!opId) continue;
    if (rejectedSlugs.has(sp.slug)) continue;

    if (!isPlausiblePrice(sp.priceMin, sp.priceMax)) {
      errors.push(`${sp.slug} ${sp.chargeType}: makul olmayan fiyat (${sp.priceMin}), atlandi`);
      continue;
    }

    const existing = db
      .select()
      .from(prices)
      .where(and(eq(prices.operatorId, opId), eq(prices.chargeType, sp.chargeType)))
      .all();

    // Unverified data never replaces a verified price, nor anything newer than itself.
    const current = existing[0];
    if (!sp.isVerified && current && (current.isVerified || (current.updatedAt && sp.asOf < current.updatedAt))) {
      continue;
    }

    // Never overwrite a verified price with a value that jumps >25%: needs manual review.
    if (existing.length > 0 && existing[0].isVerified) {
      const old = existing[0].priceMin;
      if (Math.abs(sp.priceMin - old) / old > 0.25) {
        errors.push(`${sp.slug} ${sp.chargeType}: dogrulanmis ${old} -> ${sp.priceMin} sapmasi cok buyuk, atlandi`);
        continue;
      }
    }

    if (existing.length > 0) {
      db.update(prices)
        .set({
          priceMin: sp.priceMin,
          priceMax: sp.priceMax,
          source: sp.source,
          sourceUrl: sp.sourceUrl,
          isVerified: sp.isVerified,
          updatedAt: sp.asOf,
        })
        .where(eq(prices.id, existing[0].id))
        .run();
    } else {
      db.insert(prices)
        .values({
          operatorId: opId,
          chargeType: sp.chargeType,
          priceMin: sp.priceMin,
          priceMax: sp.priceMax,
          source: sp.source,
          sourceUrl: sp.sourceUrl,
          isVerified: sp.isVerified,
          updatedAt: sp.asOf,
        })
        .run();
    }

    db.insert(priceHistory)
      .values({
        operatorId: opId,
        chargeType: sp.chargeType,
        priceMin: sp.priceMin,
        priceMax: sp.priceMax,
        source: sp.source,
      })
      .run();

    updatedCount++;
  }

  const status = errors.length === 0 ? "success" : allScraped.length > 0 ? "partial" : "failure";
  db.insert(scrapeLogs)
    .values({
      source: "operator-sites",
      status,
      operatorsUpdated: updatedCount,
      errorMessage: errors.length + warnings.length > 0 ? [...errors, ...warnings].join("; ") : null,
      startedAt,
      completedAt: new Date(),
    })
    .run();

  const parts: string[] = [];
  if (updatedCount > 0) parts.push(`${updatedCount} fiyat guncellendi (${successes.join(", ")})`);
  if (errors.length > 0) parts.push(`Hatalar: ${errors.join(", ")}`);
  if (warnings.length > 0) parts.push(`Uyarilar: ${warnings.join(", ")}`);
  if (parts.length === 0) parts.push("Guncellenecek yeni fiyat bulunamadi");

  return {
    success: allScraped.length > 0,
    operatorsUpdated: updatedCount,
    message: parts.join(". "),
  };
}
