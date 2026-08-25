import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Kosh",
  description: "AI finance controller — GR/IR reconciliation",
};

const NAV = [
  { href: "/exceptions", label: "Exceptions" },
  { href: "/close", label: "Close" },
  { href: "/chat", label: "Ask" },
];

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-neutral-950 text-neutral-100 antialiased">
        <header className="border-b border-neutral-800">
          <div className="mx-auto flex max-w-6xl items-baseline gap-8 px-6 py-4">
            <Link href="/" className="text-lg font-semibold tracking-tight">
              Kosh
            </Link>
            <nav className="flex gap-6 text-sm text-neutral-400">
              {NAV.map((item) => (
                <Link key={item.href} href={item.href} className="hover:text-neutral-100">
                  {item.label}
                </Link>
              ))}
            </nav>
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-6 py-8">{children}</main>
      </body>
    </html>
  );
}
