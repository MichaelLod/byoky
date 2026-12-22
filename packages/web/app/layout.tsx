import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import { Navbar } from './components/Navbar';
import { ProductHuntBanner } from './components/ProductHuntBanner';
import './globals.css';

// The font files are in the repo (SIL OFL 1.1, from the same packages the
// extension uses). next/font/google fetched them from Google at build time,
// and a bad answer from there failed the build (CI, 2026-12-22).
const chakraPetch = localFont({
  src: [
    { path: './fonts/chakra-petch-latin-600.woff2', weight: '600' },
    { path: './fonts/chakra-petch-latin-700.woff2', weight: '700' },
  ],
  variable: '--font-chakra',
  display: 'swap',
});

const plexSans = localFont({
  src: [
    { path: './fonts/ibm-plex-sans-latin-400.woff2', weight: '400' },
    { path: './fonts/ibm-plex-sans-latin-500.woff2', weight: '500' },
    { path: './fonts/ibm-plex-sans-latin-600.woff2', weight: '600' },
  ],
  variable: '--font-plex',
  display: 'swap',
});

const plexMono = localFont({
  src: [
    { path: './fonts/ibm-plex-mono-latin-400.woff2', weight: '400' },
    { path: './fonts/ibm-plex-mono-latin-500.woff2', weight: '500' },
  ],
  variable: '--font-mono',
  display: 'swap',
});

// Browsers keep a favicon cached under its URL, so a new icon needs a new
// URL. Bump this whenever the icon files in public/ change.
const ICON_VERSION = '?v=3';

// Render every page per request: the CSP's script nonce (middleware.ts) is
// new for each response, and Next.js can only put it on the inline scripts
// of a page it is rendering, not of one prerendered at build time.
export const dynamic = 'force-dynamic';

export const viewport: Viewport = {
  themeColor: '#07060A',
  colorScheme: 'dark',
};

export const metadata: Metadata = {
  metadataBase: new URL('https://byoky.com'),
  title: {
    default: 'Byoky — The MetaMask for API keys',
    template: '%s — Byoky',
  },
  description:
    'Keep every AI API key in one wallet. Apps connect to the wallet, the wallet proxies their calls, and your keys never leave Byoky. No servers, no accounts. 13 cloud providers plus Ollama and LM Studio, fully open source.',
  keywords: [
    'AI API key wallet',
    'LLM API key manager',
    'bring your own key',
    'BYOK',
    'browser extension',
    'API key security',
    'Chrome extension security',
    'API key theft protection',
    'secure API key storage',
    'AI key encryption',
    'protect OpenAI keys',
    'OpenAI key wallet',
    'Anthropic key wallet',
    'AI developer tools',
    'MetaMask for API keys',
    'local AI key wallet',
  ],
  alternates: {
    canonical: '/',
  },
  icons: {
    icon: [
      { url: `/favicon-v2.ico${ICON_VERSION}`, sizes: 'any' },
      { url: `/favicon-16x16.png${ICON_VERSION}`, sizes: '16x16', type: 'image/png' },
      { url: `/favicon-32x32.png${ICON_VERSION}`, sizes: '32x32', type: 'image/png' },
      { url: `/favicon-96x96.png${ICON_VERSION}`, sizes: '96x96', type: 'image/png' },
      { url: `/icon-192.png${ICON_VERSION}`, sizes: '192x192', type: 'image/png' },
      { url: `/icon-512.png${ICON_VERSION}`, sizes: '512x512', type: 'image/png' },
      { url: `/icon.svg${ICON_VERSION}`, type: 'image/svg+xml' },
    ],
    shortcut: `/favicon-v2.ico${ICON_VERSION}`,
    apple: `/apple-touch-icon.png${ICON_VERSION}`,
  },
  // No title or description here: every page inherits these two objects
  // whole, so Next fills og:/twitter:title and description from each page's
  // own title and description. A page that sets its own openGraph must also
  // give it images (opengraph-image.tsx), or its card loses the picture.
  openGraph: {
    siteName: 'Byoky',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${chakraPetch.variable} ${plexSans.variable} ${plexMono.variable}`}>
      <body>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              '@context': 'https://schema.org',
              '@type': 'SoftwareApplication',
              name: 'Byoky',
              applicationCategory: 'BrowserApplication',
              operatingSystem: 'Chrome, Firefox, iOS, Android',
              description:
                'The MetaMask for API keys. Keep every AI API key in one wallet, encrypted locally with AES-256-GCM. Apps connect to the wallet and never see your keys. No servers, no accounts, 13 cloud providers plus Ollama and LM Studio, open source.',
              url: 'https://byoky.com',
              offers: {
                '@type': 'Offer',
                price: '0',
                priceCurrency: 'USD',
              },
              isAccessibleForFree: true,
              license: 'https://opensource.org/licenses/MIT',
            }),
          }}
        />
        <ProductHuntBanner />
        <Navbar />
        {children}
      </body>
    </html>
  );
}
