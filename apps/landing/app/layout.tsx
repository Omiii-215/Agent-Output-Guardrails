import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "FinGuard — Automate Your Whole Finance Process, From Bill to Bank",
  description:
    "FinGuard collects bills into a separate inbox, scores quality, checks Indian GST and tax maths, flags changed bank details, and lets a Finance Manager approve. Rules authorize the payment and the bank approves it, with the result shown live.",
  openGraph: {
    title: "FinGuard — Automate Your Whole Finance Process",
    description:
      "Separate bill inbox, 0–100 quality score, GST checks, manager approval, rule-locked payments and live bank approval. Never paid twice.",
    type: "website",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        {/* Big Shoulders Display — condensed display */}
        {/* Instrument Serif — italic accent */}
        {/* JetBrains Mono — monospace labels */}
        {/* Instrument Sans — body */}
        <link
          href="https://fonts.googleapis.com/css2?family=Big+Shoulders+Display:wght@800;900&family=Instrument+Serif:ital@0;1&family=JetBrains+Mono:wght@400;500;700&family=Instrument+Sans:ital,wght@0,400;0,500;0,600;1,400&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="paper-grain antialiased">
        {children}
      </body>
    </html>
  );
}
