import { NextResponse } from 'next/server';
import { resolvePriceRequest } from '@/lib/pricing';

// Prices are cached in the server memory by src/lib/pricing.ts, not by Next.
export const dynamic = 'force-dynamic';

/**
 * Public list prices of one catalogue resource.
 *
 *   GET /api/pricing/key-vault?region=westeurope&currency=EUR
 *
 * 200 → PriceSheet (src/lib/price-catalog.ts); 404 → no mapping for this
 * resource, or PRICING_ENABLED=false; 400 → unknown region or currency;
 * 502 → the pricing API could not be read.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { searchParams } = new URL(request.url);

  const result = await resolvePriceRequest({
    resourceId: id,
    region: searchParams.get('region'),
    currency: searchParams.get('currency'),
  });

  return NextResponse.json(result.body, {
    status: result.status,
    headers:
      result.status === 200
        ? { 'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400' }
        : { 'Cache-Control': 'no-store' },
  });
}
