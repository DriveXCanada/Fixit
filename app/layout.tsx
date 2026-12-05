import type { Metadata, Viewport } from 'next';
import '@fontsource/anton/latin-400.css';
import '@fontsource-variable/open-sans/wght.css';
import './globals.css';
import { appUrl } from '@/lib/config';

export const metadata: Metadata = {
  metadataBase: new URL(appUrl()),
  title: 'Squeeze-In',
  description: 'Book open repair-shop time in Halifax, today.',
  applicationName: 'Squeeze-In',
  openGraph: {
    title: 'Squeeze-In: get your car in today',
    description: 'See which Halifax-area shops have an open bay today, pick a time and book it.',
    siteName: 'Squeeze-In',
    locale: 'en_CA',
    type: 'website',
  },
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#141414' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-CA">
      <body className="min-h-dvh bg-white font-sans text-ink antialiased">{children}</body>
    </html>
  );
}
