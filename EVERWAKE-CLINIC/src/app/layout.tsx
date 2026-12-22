import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";

// Two files, so a patient's phone fetches the Latin letters only when a page has some.
const arabic = localFont({
  variable: "--font-arabic",
  display: "swap",
  src: [
    { path: "../fonts/arabic-400.woff2", weight: "400" },
    { path: "../fonts/arabic-600.woff2", weight: "600" },
    { path: "../fonts/arabic-700.woff2", weight: "700" },
  ],
  declarations: [{ prop: "unicode-range", value: "U+0600-06FF, U+0750-077F, U+200C-200E, U+2010-2011, U+204F, U+2E41, U+FB50-FDFF, U+FE80-FEFC" }],
});
const latin = localFont({
  variable: "--font-latin",
  display: "swap",
  preload: false,
  src: [
    { path: "../fonts/latin-400.woff2", weight: "400" },
    { path: "../fonts/latin-600.woff2", weight: "600" },
    { path: "../fonts/latin-700.woff2", weight: "700" },
  ],
});

export const metadata: Metadata = {
  title: { default: "Everwake Clinic", template: "%s" },
};
export const viewport: Viewport = { themeColor: "#0b222e" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ar" dir="rtl" className={`${arabic.variable} ${latin.variable}`}>
      <body>{children}</body>
    </html>
  );
}
