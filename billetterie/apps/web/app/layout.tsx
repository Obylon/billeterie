import "@fontsource-variable/schibsted-grotesk/index.css";
import "@fontsource-variable/fraunces/full.css";
import "@fontsource-variable/fraunces/full-italic.css";
import "./globals.css";
import type { Metadata, Viewport } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: { default: "Souche, billetterie de spectacles", template: "%s | Souche" },
  description: "Concerts, théâtre, festivals, humour, opéra et danse : trouvez un spectacle et ses prochaines dates.",
};

export const viewport: Viewport = { themeColor: "#120e1c" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="fr" data-scroll-behavior="smooth">
      <body>
        <header className="site-header">
          <Link href="/" className="brand">Souche</Link>
          <nav>
            <Link href="/#programme">Programme</Link>
            <Link href="/reservations">Mes billets</Link>
          </nav>
        </header>
        <main>{children}</main>
        <footer className="site-footer">
          <p>Catalogue de démonstration : les spectacles, les artistes et les salles sont fictifs.</p>
        </footer>
      </body>
    </html>
  );
}
