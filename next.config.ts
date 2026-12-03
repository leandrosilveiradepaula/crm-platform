import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // Simulator audio notes (Configurações → Canais) go through a server action, up to 4 MB.
    serverActions: { bodySizeLimit: '5mb' },
  },
};

export default nextConfig;
