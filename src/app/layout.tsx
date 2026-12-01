import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { PLATFORM_PRODUCT } from "@/config/brand";
import { ThemeProvider } from "@/components/providers/ThemeProvider";
import { AuthProvider } from "@/components/providers/AuthProvider";
import { getUserTheme } from "@/app/actions/theme-actions";
import { Toaster } from "@/components/ui/sonner";
import { loadWorkspaceShell } from "@/lib/workspace-shell";
import { DEFAULT_BRAND_COLOR } from "@/config/workspace";

const inter = Inter({ subsets: ["latin"], variable: "--ds-font-inter" });

export const metadata: Metadata = {
  title: PLATFORM_PRODUCT.name,
  description: "CRM modular, multiempresa e configurável",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const [theme, shell] = await Promise.all([getUserTheme(), loadWorkspaceShell()]);
  // Brand color is a vetted preset name, applied as a data attribute that
  // tokens.css maps to color primitives; the default needs no attribute.
  const brandColor = shell.workspace.color === DEFAULT_BRAND_COLOR ? undefined : shell.workspace.color;

  return (
    <html lang="pt-BR" suppressHydrationWarning className={inter.variable} data-brand-color={brandColor}>
      <body>
        <ThemeProvider initialTheme={theme}>
          <AuthProvider>
            {children}
            <Toaster />
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
