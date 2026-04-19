import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import Nav from "./components/Nav";
import MarketBanner from "./components/MarketBanner";
import { getLeadCountsByMarket } from "@/lib/db";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "RepackIt CRM",
  description: "YouTube Creator Distribution Engine",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Fetch global lead counts once per render — these are stable enough to
  // live in the shared layout. The client MarketBanner picks which number
  // to display based on the active filter.
  const counts = await getLeadCountsByMarket();

  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full bg-white text-gray-900">
        <Nav />
        <MarketBanner counts={counts} />
        <main className="mx-auto max-w-7xl px-6 py-8">{children}</main>
        <footer className="mx-auto max-w-7xl px-6 pb-8 pt-12 text-xs text-gray-400">
          RepackIt CRM · {new Date().getFullYear()}
        </footer>
      </body>
    </html>
  );
}
