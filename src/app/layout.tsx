import type { Metadata } from "next";
import Link from "next/link";
import { Nav } from "./nav";
import "./globals.css";

export const metadata: Metadata = {
  title: "Kosh",
  description: "AI finance controller — GR/IR reconciliation",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-neutral-950 text-neutral-100 antialiased">
        <header className="sticky top-0 z-10 border-b border-neutral-800 bg-neutral-950/90 backdrop-blur">
          <div className="mx-auto flex max-w-6xl items-center gap-6 px-6 py-3">
            <Link href="/" className="flex items-baseline gap-2">
              <span className="text-lg font-semibold tracking-tight">Kosh</span>
              <span className="hidden text-xs text-neutral-500 sm:inline">
                AI finance controller
              </span>
            </Link>
            <Nav />
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-6 py-8">{children}</main>
        <footer className="mx-auto max-w-6xl px-6 pb-10 text-xs text-neutral-600">
          Synthetic batch, seed 42. No real payout was made — the payout provider is simulated.
        </footer>
      </body>
    </html>
  );
}
