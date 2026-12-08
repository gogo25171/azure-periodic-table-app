'use client';

/*
 * Price card of the resource sheet: "from X / month", then the list prices by
 * SKU, meter and billing unit for the chosen region and currency, read from
 * /api/pricing/[id]. Self-contained on purpose (one element inserted in the
 * sheet): it renders nothing for a resource without a price mapping, and only
 * a link to the pricing page when the API cannot be read.
 */

import { useEffect, useState } from 'react';
import { useLanguage } from '@/i18n/LanguageContext';
import {
  HOURS_PER_MONTH,
  PRICE_CURRENCIES,
  PRICE_REGIONS,
  hasPriceSource,
  type PriceCurrency,
  type PriceRow,
  type PriceSheet,
} from '@/lib/price-catalog';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { Label } from './ui/label';
import { Skeleton } from './ui/skeleton';
import { URLBox } from './ui/url-box';

const COLLAPSED_ROWS = 10;

const SELECT =
  'mt-1 block rounded-md border border-border bg-background px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-ring';

const defaultCurrency = (language: string): PriceCurrency => (language === 'fr' ? 'EUR' : 'USD');

type State =
  | { status: 'loading' }
  | { status: 'ready'; sheet: PriceSheet }
  | { status: 'error' }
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
  const supported = hasPriceSource(provider, resourceId);
  const regions = PRICE_REGIONS[provider];

  const [region, setRegion] = useState(regions?.default ?? '');
  const [currency, setCurrency] = useState<PriceCurrency>(defaultCurrency(language));
  const [state, setState] = useState<State>({ status: 'loading' });
  const [expanded, setExpanded] = useState(false);

  // The stored language is only applied after mount: follow it until the
  // visitor picks a currency on purpose.
  useEffect(() => {
    setCurrency(defaultCurrency(language));
  }, [language]);

  useEffect(() => {
    if (!supported) return;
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
        const body = await response.json().catch(() => ({}));
        setState({ status: body?.error === 'disabled' ? 'disabled' : 'error' });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: 'error' });
      });

    return () => controller.abort();
  }, [supported, resourceId, region, currency]);

  if (!supported || !regions || state.status === 'disabled') return null;

  const money = (value: number) =>
    new Intl.NumberFormat(language, {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: value > 0 && value < 1 ? 4 : 2,
    }).format(value);

  const date = (iso: string) =>
    new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(
      new Date(iso)
    );

  const unitLabel = (row: PriceRow) =>
    row.tierMinimumUnits > 0
      ? `${row.unit} (${t('pricing.tierFrom', { units: row.tierMinimumUnits })})`
      : row.unit;

  return (
    <div className="my-6">
      <Card>
        <CardHeader>
          <CardTitle>{t('pricing.title')}</CardTitle>
          <CardDescription>{t('pricing.description')}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="mb-4 flex flex-wrap gap-4">
            <div>
              <Label htmlFor="price-region">{t('pricing.region')}</Label>
              <select
                id="price-region"
                className={SELECT}
                value={region}
                onChange={(event) => setRegion(event.target.value)}
              >
                {Object.entries(regions.regions).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label htmlFor="price-currency">{t('pricing.currency')}</Label>
              <select
                id="price-currency"
                className={SELECT}
                value={currency}
                onChange={(event) => setCurrency(event.target.value as PriceCurrency)}
              >
                {PRICE_CURRENCIES.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {state.status === 'loading' && (
            <div aria-busy="true" aria-label={t('pricing.loading')}>
              <Skeleton className="mb-3 h-8 w-48" />
              <Skeleton className="h-32 w-full" />
            </div>
          )}

          {state.status === 'error' && (
            <div className="text-sm">
              <p className="mb-3 text-muted-foreground">{t('pricing.unavailable')}</p>
              {pricingUrl && <URLBox href={pricingUrl} text={t('pricing.pricingPage')} size="md" />}
            </div>
          )}

          {state.status === 'ready' && (
            <>
              {state.sheet.startingAt && (
                <div className="mb-4">
                  <p className="text-2xl font-semibold">
                    {t('pricing.startingAt', { amount: money(state.sheet.startingAt.monthly) })}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {t('pricing.startingAtDetail', {
                      product: state.sheet.startingAt.row.product,
                      sku: state.sheet.startingAt.row.sku,
                      price: money(state.sheet.startingAt.row.price),
                      unit: state.sheet.startingAt.row.unit,
                      hours: HOURS_PER_MONTH,
                    })}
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
                            <div className="text-xs text-muted-foreground">{row.sku}</div>
                          </td>
                          <td className="px-3 py-2">{row.meter}</td>
                          <td className="px-3 py-2 whitespace-nowrap">{unitLabel(row)}</td>
                          <td className="px-3 py-2 text-right font-mono whitespace-nowrap">
                            {money(row.price)}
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
                {t('pricing.disclaimer', { date: date(state.sheet.fetchedAt) })}
              </p>
              <URLBox href={state.sheet.calculatorUrl} text={t('pricing.calculator')} size="md" />
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
