import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { PLATFORM_PRODUCT } from "@/config/brand";
import { ThemeProvider } from "@/components/providers/ThemeProvider";
import { AuthProvider } from "@/components/providers/AuthProvider";
import { getUserTheme } from "@/app/actions/theme-actions";
import { Toaster } from "@/components/ui/sonner";

const inter = Inter({ subsets: ["latin"], variable: "--ds-font-inter" });

export const metadata: Metadata = {
  title: PLATFORM_PRODUCT.name,
  description: "CRM comercial modular, multiempresa e configurável",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const theme = await getUserTheme();

  return (
    <html lang="pt-BR" suppressHydrationWarning className={inter.variable}>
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
