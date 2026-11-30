import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "FinGuard — Automated Invoice Control, Quality Scoring & GST Verification",
  description:
    "Automatically collect invoices in a separated database, score quality and missing context, verify Indian GST and tax math, share live status with all operators, users and managers, and authorize payouts automatically without human approvers.",
  openGraph: {
    title: "FinGuard — Automated Invoice Intake, GST Verification & Zero-Approver Control",
    description:
      "Separated intake database, 0–100 quality segregation, GST verification, universal status visibility, and reliable automated authorization.",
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
