import type { Metadata, Viewport } from 'next';
import '@fontsource/marcellus/latin.css';
import '@fontsource-variable/instrument-sans/index.css';
import '@fontsource-variable/newsreader/index.css';
import '@fontsource-variable/newsreader/wght-italic.css';
import './globals.css';

export const metadata: Metadata = { title: 'GENESIS', description: 'A small living world whose inhabitants are minds you did not write.' };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#0b1213' };

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en" suppressHydrationWarning><body>{children}</body></html>;
}
