import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { getSiteUrl } from "@/lib/siteUrl";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const siteUrl = getSiteUrl();

const structuredData = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Person",
      "@id": "https://sreenaresh1.github.io/#person",
      name: "Sree Naresh A",
      alternateName: "SreeNaresh1",
      url: "https://sreenaresh1.github.io/",
      sameAs: [
        "https://github.com/SreeNaresh1",
        "https://www.linkedin.com/in/sreenaresh1/",
        "https://www.npmjs.com/~sreenaresh1",
      ],
    },
    {
      "@type": "Organization",
      "@id": `${siteUrl}/#organization`,
      name: "Episteme AI",
      url: siteUrl,
      logo: `${siteUrl}/brand-logo.jpg`,
      founder: { "@id": "https://sreenaresh1.github.io/#person" },
      sameAs: ["https://github.com/SreeNaresh1/episteme-ai"],
    },
    {
      "@type": "WebSite",
      "@id": `${siteUrl}/#website`,
      name: "Episteme AI",
      url: siteUrl,
      description:
        "Autonomous Agentic AI by Sree Naresh A that transforms career ambitions into scheduled, prerequisite-ordered weekly roadmaps using 100% verified free public resources.",
      publisher: { "@id": `${siteUrl}/#organization` },
      author: { "@id": "https://sreenaresh1.github.io/#person" },
    },
    {
      "@type": "SoftwareApplication",
      "@id": `${siteUrl}/#application`,
      name: "Episteme AI",
      applicationCategory: "EducationalApplication",
      operatingSystem: "Web",
      url: siteUrl,
      description:
        "Autonomous Self-Healing Learning Path Engine with real-time Cheerio DOM paywall detection, self-healing link resolution, and approval-gated calendar scheduling.",
      isAccessibleForFree: true,
      offers: {
        "@type": "Offer",
        price: "0",
        priceCurrency: "USD",
      },
      sameAs: "https://github.com/SreeNaresh1/episteme-ai",
      author: { "@id": "https://sreenaresh1.github.io/#person" },
      publisher: { "@id": `${siteUrl}/#organization` },
    },
  ],
};

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: "Episteme AI — Autonomous Self-Healing Learning Path Engine",
  description:
    "Autonomous Agentic AI built by Sree Naresh A (SreeNaresh1) that transforms career ambitions into scheduled, prerequisite-ordered weekly roadmaps using 100% verified free public resources with real-time paywall detection and self-healing link resolution.",
  authors: [{ name: "Sree Naresh A", url: "https://sreenaresh1.github.io/" }],
  creator: "Sree Naresh A",
  alternates: {
    canonical: "/",
  },
  robots: {
    index: true,
    follow: true,
  },
  verification: {
    google: "pvxNeqM3xc8thyxySpHqERvPZGM7cF4ewurep0lcs1M",
  },
  keywords: ["episteme", "episteme-check", "Sree Naresh A", "agentic ai", "learning path builder", "self-healing links", "free education", "autonomous curriculum", "public courseware", "calendar scheduling"],
  openGraph: {
    title: "Episteme AI — Autonomous Self-Healing Learning Path Engine",
    description: "Autonomous Agentic AI that turns career ambitions into scheduled, self-healing weekly curriculums using verified 100% free public resources.",
    type: "website",
    url: "/",
    images: [{ url: "/brand-logo.jpg", width: 1024, height: 1024, alt: "Episteme AI Logo" }],
  },
  icons: {
    icon: [
      { url: '/icon.svg', type: 'image/svg+xml' },
      { url: '/favicon.ico' },
      { url: '/icon.png', sizes: '32x32', type: 'image/png' },
    ],
    apple: '/apple-icon.png',
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={inter.variable}>
      <head>
        <link rel="icon" href="/icon.svg" type="image/svg+xml" />
        <link rel="icon" href="/favicon.ico" sizes="any" />
        <link rel="apple-touch-icon" href="/apple-icon.png" />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify(structuredData).replace(/</g, "\\u003c"),
          }}
        />
      </head>
      <body className="antialiased">{children}</body>
    </html>
  );
}
