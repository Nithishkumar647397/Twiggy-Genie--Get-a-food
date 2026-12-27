import type { Metadata } from "next";
import Link from "next/link";
import { NavLinks } from "@/components/NavLinks";
import "./globals.css";

export const metadata: Metadata = {
  title: "Twiggy Genie",
  description: "Allergy-safe food ordering with confirmation previews and MCP support.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="site-header">
          <div className="nav">
            <Link href="/" className="brand">
              <span className="brand-dot" aria-hidden="true" />
              Twiggy Genie
            </Link>
            <NavLinks />
          </div>
        </header>
        <main className="container">{children}</main>
      </body>
    </html>
  );
}
