import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "SEPLAG-RJ | Monitoramento de Contratos & Publicações DOERJ",
  description:
    "Painel executivo de monitoramento de vigência contratual, catalogação de Termos Aditivos e Apostilamentos publicados no Diário Oficial do Estado do Rio de Janeiro (DOERJ).",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="pt-BR"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-[#f4f6f9] text-slate-900">
        {children}
      </body>
    </html>
  );
}
