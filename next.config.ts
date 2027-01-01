import type { NextConfig } from 'next';
import { version } from './package.json';

const phoneApp: NextConfig = {
  output: 'export',
  trailingSlash: true,
  pageExtensions: ['tsx'],
  env: { NEXT_PUBLIC_APP_VERSION: version },
};

const website: NextConfig = {
  distDir: process.env.NEXT_BUILD_DIR || '.next',
  pageExtensions: ['web.tsx', 'tsx', 'ts'],
  headers: async () => [
    {
      source: '/api/:path*',
      headers: [
        { key: 'Access-Control-Allow-Origin', value: 'https://localhost' },
        { key: 'Access-Control-Allow-Methods', value: 'GET, POST, OPTIONS' },
        {
          key: 'Access-Control-Allow-Headers',
          value: 'Authorization, Content-Type',
        },
      ],
    },
  ],
};

export default process.env.NEXT_PUBLIC_API_URL ? phoneApp : website;
