import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Hit Dot Clown | Carnival Game',
  description: 'ESP32 carnival target game dashboard and demo controller.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
