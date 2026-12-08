/* src/app/layout.tsx */

import { ThemeProvider } from '@/components/theme-provider';
import { CloudProviderProvider } from '@/contexts/CloudProviderContext';
import { LanguageProvider, DEFAULT_LANGUAGE } from '@/i18n/LanguageContext';
import './globals.css';
import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import Script from 'next/script';
import TableWrapper from '@/components/table-wrapper';
import NavigationProgress from '@/components/navigation-progress';
import { analyticsEnabled, umamiConfig } from '@/lib/analytics';

declare global {
  interface Window {
    // @ts-ignore
    gtag: any;
  }
}

const inter = Inter({ subsets: ['latin'] });

// Read when the layout renders, which is during `next build` for the static
// pages: set it before building.
const gaTrackingId = process.env.GA_TRACKING_ID?.trim() ?? '';

const description =
  'An essential resource for cloud developers, engineers, architects, and consultants seeking to understand Azure services. It provides links to Microsoft Learn documentation, examples of infrastructure as code using Terraform, Bicep, and ARM templates, as well as direct links to the Azure Portal for managing and deploying new resources.';

const previewImage =
  'https://azure-periodic-table.onwardplatforms.com/periodic-table.png';

// Declared through the Metadata API: `next/head` is not supported in the app
// directory and logs a warning at runtime.
export const metadata: Metadata = {
  title: 'The Azure Periodic Table',
  description,
  openGraph: {
    title: 'Azure Periodic Table',
    description,
    images: [{ url: previewImage, alt: 'The Azure Periodic Table' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Azure Periodic Table',
    description,
    images: [{ url: previewImage, alt: 'The Azure Periodic Table' }],
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    // next-themes sets the theme class and color-scheme on <html> before React
    // hydrates, so these attributes differ from the server HTML on purpose.
    <html
      lang={DEFAULT_LANGUAGE}
      style={{ width: '100%' }}
      suppressHydrationWarning
    >
      {analyticsEnabled && (
        <Script
          defer
          strategy="afterInteractive"
          src={umamiConfig.scriptUrl}
          data-website-id={umamiConfig.websiteId}
        />
      )}
      {gaTrackingId && (
        <>
          <Script
            async
            strategy="afterInteractive"
            src={`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(gaTrackingId)}`}
          />
          <Script id="google-analytics" strategy="afterInteractive">
            {`
              window.dataLayer = window.dataLayer || [];
              function gtag(){window.dataLayer.push(arguments);}
              gtag('js', new Date());

              gtag('config', ${JSON.stringify(gaTrackingId).replace(/</g, '\\u003c')});
            `}
          </Script>
        </>
      )}
      <body className={inter.className} style={{ width: '100%' }}>
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
          <LanguageProvider>
            <NavigationProgress />
            <CloudProviderProvider>
              <TableWrapper>
                <>{children}</>
              </TableWrapper>
            </CloudProviderProvider>
          </LanguageProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
