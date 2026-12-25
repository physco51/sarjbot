import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const SOURCE_URL = "https://www.petrolofisi.com.tr/akaryakit-fiyatlari/istanbul-akaryakit-fiyatlari";

// Tablo sütunları: Şehir | Benzin | Motorin | ... ; her hücrede KDV dahil fiyat "with-tax" span'indedir.
function parsePrices(html: string): { benzin: number; motorin: number } | null {
  const row = html.match(/<tr[^>]*data-disctrict-name="ISTANBUL \(AVRUPA\)"[\s\S]*?<\/tr>/)?.[0];
  if (!row) return null;
  const [benzin, motorin] = [...row.matchAll(/class="with-tax">\s*(\d{1,3}(?:\.\d{1,2})?)\s*</g)].map((m) => parseFloat(m[1]));
  return benzin > 0 && motorin > 0 ? { benzin, motorin } : null;
}

// GET /api/akaryakit          -> en fazla 1 saatlik önbellek
// GET /api/akaryakit?yenile=1 -> kaynaktan anlık okur
export async function GET(request: NextRequest) {
  const refresh = request.nextUrl.searchParams.has("yenile");
  try {
    const res = await fetch(SOURCE_URL, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      },
      signal: AbortSignal.timeout(15000),
      ...(refresh ? { cache: "no-store" as const } : { next: { revalidate: 3600 } }),
    });
    const prices = res.ok ? parsePrices(await res.text()) : null;
    if (!prices) return unavailable();
    return NextResponse.json({
      ...prices,
      source: "Petrol Ofisi",
      city: "Istanbul Avrupa",
      updatedAt: new Date().toISOString(),
    });
  } catch {
    return unavailable();
  }
}

// Eski bir fiyatı güncelmiş gibi göstermek yerine hata döndür.
function unavailable() {
  return NextResponse.json({ error: "Akaryakıt fiyatı alınamadı" }, { status: 502 });
}
