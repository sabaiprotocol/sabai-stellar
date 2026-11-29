import type { NextConfig } from 'next';
import { securityHeaders } from './src/config/security';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  sassOptions: {
    additionalData: `@use '@/styles/mixins' as *;\n@use '@/styles/settings' as *;\n`,
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: securityHeaders(process.env.NODE_ENV === 'development'),
      },
    ];
  },
};

export default nextConfig;
