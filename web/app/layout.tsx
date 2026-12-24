import type { Metadata } from "next";
import { IBM_Plex_Mono, Zilla_Slab } from "next/font/google";
import "./globals.css";

const zilla = Zilla_Slab({ subsets: ["latin"], weight: ["400", "600", "700"], variable: "--font-zilla" });
const plex = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "600"], variable: "--font-plex" });

export const metadata: Metadata = {
  title: "Twenty Questions",
  description: "A yes/no vault for AI agents that tracks how much its answers have already given away.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${zilla.variable} ${plex.variable}`}>
      <body>{children}</body>
    </html>
  );
}
