import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // Proje kökünü sabitle: üst dizinlerdeki bir lockfile, Next.js'in ev dizinini
  // kök seçip tüm diski izlemesine neden olmasın.
  outputFileTracingRoot: __dirname,
  turbopack: { root: __dirname },
};

export default nextConfig;
