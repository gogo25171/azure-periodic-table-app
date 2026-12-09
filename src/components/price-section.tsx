'use client';

/*
 * Price card of the resource sheet: "from X / month", then the list prices by
 * product, meter and billing unit for the chosen region and currency, read from
 * /api/pricing/[id]. Self-contained on purpose (one element inserted in the
 * sheet). Every case says what it shows:
 *
 *   live        prices from the provider's official API
 *   estimate    the "from" amount derived from an hourly price (730 h a month)
 *   free        a resource the provider does not bill by itself
 *   no mapping  no reliable price query yet: link to the pricing page
 *   unavailable the API could not be read, or needs a key this site lacks
 */

import { useEffect, useState } from 'react';
import { useLanguage } from '@/i18n/LanguageContext';
import {
  HOURS_PER_MONTH,
  PRICE_SOURCES,
  priceSupport,
  type PriceError,
  type PriceRow,
  type PriceSheet,
} from '@/lib/price-catalog';
import { Badge } from './ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { Label } from './ui/label';
import { Skeleton } from './ui/skeleton';
import { URLBox } from './ui/url-box';

const COLLAPSED_ROWS = 10;

const SELECT =
  'mt-1 block max-w-full rounded-md border border-border bg-background px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-ring';

/** The currency of the language when the source has it, else the source default. */
const preferredCurrency = (language: string, currencies: readonly string[]): string => {
  const wanted = language === 'fr' ? 'EUR' : 'USD';
  return currencies.includes(wanted) ? wanted : currencies[0] ?? 'USD';
};

type State =
  | { status: 'loading' }
  | { status: 'ready'; sheet: PriceSheet }
  | { status: 'unavailable' }
  | { status: 'not-configured' }
  | { status: 'disabled' };

export default function PriceSection({
  resourceId,
  provider,
  pricingUrl,
}: {
  resourceId: string;
  provider: string;
  /** Pricing page of the resource, shown when the live prices are unavailable. */
  pricingUrl?: string;
}) {
  const { language, t } = useLanguage();
  const support = priceSupport(provider, resourceId);
  const source = PRICE_SOURCES[provider];
  const currencies = source?.currencies ?? [];

  const [region, setRegion] = useState(source?.defaultRegion ?? '');
  const [chosenCurrency, setChosenCurrency] = useState<string | null>(null);
  const [state, setState] = useState<State>({ status: 'loading' });
  const [expanded, setExpanded] = useState(false);

  // Until the visitor picks a currency, follow the language (applied after mount).
  const currency =
    chosenCurrency && currencies.includes(chosenCurrency)
      ? chosenCurrency
      : preferredCurrency(language, currencies);

  useEffect(() => {
    if (support !== 'live') return;
    const controller = new AbortController();
    setState({ status: 'loading' });
    setExpanded(false);

    const params = new URLSearchParams({ region, currency });
    fetch(`/api/pricing/${encodeURIComponent(resourceId)}?${params.toString()}`, {
      signal: controller.signal,
    })
      .then(async (response) => {
        if (response.ok) {
          setState({ status: 'ready', sheet: (await response.json()) as PriceSheet });
          return;
        }
        const body = (await response.json().catch(() => ({}))) as { error?: PriceError };
        if (body?.error === 'disabled') setState({ status: 'disabled' });
        else if (body?.error === 'not-configured' || body?.error === 'too-large') {
          setState({ status: 'not-configured' });
        } else setState({ status: 'unavailable' });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: 'unavailable' });
      });

    return () => controller.abort();
  }, [support, resourceId, region, currency]);

  if (!source || state.status === 'disabled') return null;

  const links = (
    <div className="flex flex-wrap gap-x-4 gap-y-2">
      {pricingUrl && <URLBox href={pricingUrl} text={t('pricing.pricingPage')} size="md" />}
      <URLBox href={source.calculatorUrl} text={t('pricing.calculator')} size="md" />
    </div>
  );

  // Without a live source, the card still says why there is no price.
  if (support !== 'live') {
    return (
      <div className="my-6">
        <Card>
          <CardHeader>
            <CardTitle>{t('pricing.title')}</CardTitle>
          </CardHeader>
          <CardContent>
            {support === 'free' ? (
              <p className="mb-4 text-sm">
                <Badge variant="secondary" className="mr-2">
                  {t('pricing.freeBadge')}
                </Badge>
                {t('pricing.free')}
              </p>
            ) : (
              <p className="mb-4 text-sm text-muted-foreground">{t('pricing.notMapped')}</p>
            )}
            {links}
          </CardContent>
        </Card>
      </div>
    );
  }

  // Amounts are written in the currency the server answered in.
  const money = (value: number) =>
    new Intl.NumberFormat(language, {
      style: 'currency',
      currency: state.status === 'ready' ? state.sheet.currency : currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: value > 0 && value < 1 ? 6 : 2,
    }).format(value);

  const date = (iso: string) =>
    new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(
      new Date(iso)
    );

  const unitLabel = (row: PriceRow) =>
    row.tierMinimumUnits > 0
      ? `${row.unit} (${t('pricing.tierFrom', { units: row.tierMinimumUnits })})`
      : row.unit;

  const headline = state.status === 'ready' ? state.sheet.startingAt : undefined;

  return (
    <div className="my-6">
      <Card>
        <CardHeader>
          <CardTitle>{t('pricing.title')}</CardTitle>
          <CardDescription>{t('pricing.description')}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="mb-4 flex flex-wrap gap-4">
            <div className="min-w-0">
              <Label htmlFor="price-region">{t('pricing.region')}</Label>
              <select
                id="price-region"
                className={SELECT}
                value={region}
                onChange={(event) => setRegion(event.target.value)}
              >
                {Object.entries(source.regions).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label htmlFor="price-currency">{t('pricing.currency')}</Label>
              {currencies.length > 1 ? (
                <select
                  id="price-currency"
                  className={SELECT}
                  value={currency}
                  onChange={(event) => setChosenCurrency(event.target.value)}
                >
                  {currencies.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              ) : (
                <p id="price-currency" className="mt-1 py-1 text-sm" title={t('pricing.onlyCurrency')}>
                  {currency}
                </p>
              )}
            </div>
          </div>

          {state.status === 'loading' && (
            <div aria-busy="true" aria-label={t('pricing.loading')}>
              <Skeleton className="mb-3 h-8 w-48" />
              <Skeleton className="h-32 w-full" />
            </div>
          )}

          {(state.status === 'unavailable' || state.status === 'not-configured') && (
            <div className="text-sm">
              <p className="mb-3 text-muted-foreground">
                {state.status === 'unavailable'
                  ? t('pricing.unavailable')
                  : t('pricing.notConfigured')}
              </p>
              {links}
            </div>
          )}

          {state.status === 'ready' && (
            <>
              {headline && (
                <div className="mb-4">
                  <p className="flex flex-wrap items-center gap-2 text-2xl font-semibold">
                    {t('pricing.startingAt', { amount: money(headline.monthly) })}
                    {headline.estimated && (
                      <Badge variant="outline" title={t('pricing.estimateHint', { hours: HOURS_PER_MONTH })}>
                        {t('pricing.estimate')}
                      </Badge>
                    )}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {t('pricing.startingAtDetail', {
                      product: [headline.row.product, headline.row.sku].filter(Boolean).join(' '),
                      price: money(headline.row.price),
                      unit: headline.row.unit,
                    })}
                    {headline.estimated && ` ${t('pricing.estimateHint', { hours: HOURS_PER_MONTH })}`}
                  </p>
                </div>
              )}

              {state.sheet.rows.length === 0 ? (
                <p className="mb-4 text-sm text-muted-foreground">{t('pricing.noPrices')}</p>
              ) : (
                <div className="mb-2 overflow-x-auto rounded-md border border-border">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-muted/50 text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2 font-medium">{t('pricing.product')}</th>
                        <th className="px-3 py-2 font-medium">{t('pricing.meter')}</th>
                        <th className="px-3 py-2 font-medium">{t('pricing.unit')}</th>
                        <th className="px-3 py-2 text-right font-medium">{t('pricing.price')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(expanded
                        ? state.sheet.rows
                        : state.sheet.rows.slice(0, COLLAPSED_ROWS)
                      ).map((row, index) => (
                        <tr key={index} className="border-t border-border align-top">
                          <td className="px-3 py-2">
                            <div>{row.product}</div>
                            {row.sku && (
                              <div className="text-xs text-muted-foreground">{row.sku}</div>
                            )}
                          </td>
                          <td className="px-3 py-2">{row.meter}</td>
                          <td className="px-3 py-2 whitespace-nowrap">{unitLabel(row)}</td>
                          <td className="px-3 py-2 text-right font-mono whitespace-nowrap">
                            {row.price === 0 ? t('pricing.freeBadge') : money(row.price)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {state.sheet.rows.length > COLLAPSED_ROWS && (
                <button
                  type="button"
                  className="mb-2 text-sm underline underline-offset-2 hover:text-foreground"
                  onClick={() => setExpanded((value) => !value)}
                >
                  {expanded
                    ? t('pricing.showLess')
                    : t('pricing.showAll', { count: state.sheet.rows.length })}
                </button>
              )}

              {state.sheet.totalRows > state.sheet.rows.length && (
                <p className="mb-2 text-xs text-muted-foreground">
                  {t('pricing.truncated', {
                    shown: state.sheet.rows.length,
                    total: state.sheet.totalRows,
                  })}
                </p>
              )}

              <p className="mb-4 text-xs text-muted-foreground">
                {t('pricing.disclaimer', {
                  date: date(state.sheet.fetchedAt),
                  source: state.sheet.source,
                })}
              </p>
              {links}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
