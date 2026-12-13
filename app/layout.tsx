import type { ReactNode } from "react";

export const metadata = { title: "PampaMarket Support (demo)", description: "Fictional support agent used for an evals lab" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es">
      <body style={{ fontFamily: "system-ui, sans-serif", margin: 0, background: "#f6f6f4", color: "#1d1d1b" }}>{children}</body>
    </html>
  );
}
