import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // The whole app is a client application (3D, sockets); static-export friendly settings.
  output: "export",
  images: { unoptimized: true },
  trailingSlash: false,
  // The exported app talks to the API server by absolute URL, so no rewrites are needed.
};

export default nextConfig;
