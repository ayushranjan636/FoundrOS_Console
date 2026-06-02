import type { Metadata } from "next";
import "./globals.css";
import "./animations.css";
import AppShell from "./components/AppShell";
import Providers from "./providers";

export const metadata: Metadata = {
  title: "FoundrOS — AI Office",
  description: "Local AI team workspace for FoundrOS.",
};

const themeScript = `try{var t=localStorage.getItem('theme')||(window.matchMedia&&window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark');document.documentElement.dataset.theme=t;}catch(e){document.documentElement.dataset.theme='dark';}`;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <Providers>
          <AppShell>{children}</AppShell>
        </Providers>
      </body>
    </html>
  );
}
