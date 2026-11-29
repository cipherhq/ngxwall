import type { Metadata } from 'next';
import './globals.css';
import './visual-system.css';

export const metadata: Metadata = { title: 'ngxwall', description: 'A personal market research wall' };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
