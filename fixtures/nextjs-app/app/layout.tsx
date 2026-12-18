import type { ReactNode } from "react";
import "./globals.css";

export const metadata = {
  title: "Next.js App Fixture",
  description: "Zetilace Sieve fixture — App Router, Pages Router, and client/server boundaries.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
