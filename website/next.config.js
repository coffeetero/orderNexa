// next.config.js
/** @type {import('next').NextConfig} */

// const dns = require('dns');
// dns.setDefaultResultOrder('ipv4first');

const nextConfig = {
  images: { unoptimized: true },
  poweredByHeader: false,
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      ],
    }];
  },
  // async redirects() {
  //   return [
  //     { source: '/customer', destination: '/account', permanent: true },
  //     { source: '/customer/:path*', destination: '/account/:path*', permanent: true },
  //   ];
  // },

};

module.exports = nextConfig;
