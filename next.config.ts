import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  serverExternalPackages: ['pg', 'pdfkit', 'sharp'],
  // Shop updates can carry up to 6 photos.
  experimental: { serverActions: { bodySizeLimit: '50mb' } },
};

export default nextConfig;
