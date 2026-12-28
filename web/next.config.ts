import type { NextConfig } from 'next';

const isDev = process.env.NODE_ENV === 'development';

const nextConfig: NextConfig = {
  ...(isDev ? {} : { output: 'export' }),
  basePath: '/admin',
  trailingSlash: true,
  images: {
    unoptimized: true,
  },
  eslint: {
    ignoreDuringBuilds: true,
  },
  ...(isDev
    ? {
        async redirects() {
          return [
            {
              source: '/',
              destination: '/admin/',
              basePath: false,
              permanent: false,
            },
          ];
        },
        async rewrites() {
          return [
            {
              source: '/api/:path*',
              destination: 'http://127.0.0.1:3000/admin/api/:path*',
            },
          ];
        },
      }
    : {}),
};

export default nextConfig;
