import type { Metadata, Viewport } from "next";
import { Manrope, Newsreader } from "next/font/google";
import { AppFooter } from "@/components/common/app-footer";
import { AppHeader } from "@/components/common/app-header";
import "./globals.css";

const manrope = Manrope({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-ui",
  weight: "variable",
});

const newsreader = Newsreader({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-editorial",
  weight: "variable",
  style: ["normal", "italic"],
  axes: ["opsz"],
});

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000",
  ),
  title: {
    default: "OpenReview Chess — Unlimited local chess analysis",
    template: "%s · OpenReview Chess",
  },
  description:
    "Import public Chess.com games or PGN files and review every move with Stockfish running privately in your browser.",
  applicationName: "OpenReview Chess",
  keywords: ["chess analysis", "Stockfish", "PGN review", "local chess engine"],
  openGraph: {
    title: "OpenReview Chess",
    description: "Unlimited local chess analysis, directly in your browser.",
    type: "website",
    siteName: "OpenReview Chess",
    images: [
      {
        url: "/og.png",
        width: 1536,
        height: 1024,
        alt: "OpenReview Chess — local chess analysis",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "OpenReview Chess",
    description: "Unlimited local chess analysis, directly in your browser.",
    images: ["/og.png"],
  },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  colorScheme: "light",
  themeColor: "#f7f5ef",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      className={`${manrope.variable} ${newsreader.variable}`}
      data-scroll-behavior="smooth"
    >
      <body>
        <a className="skip-link" href="#main-content">
          Skip to content
        </a>
        <div className="app-frame">
          <AppHeader />
          <main id="main-content" className="app-main">
            {children}
          </main>
          <AppFooter />
        </div>
      </body>
    </html>
  );
}
