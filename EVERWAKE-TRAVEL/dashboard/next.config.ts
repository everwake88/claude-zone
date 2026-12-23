import type { NextConfig } from 'next';

const config: NextConfig = {
  output: process.env.STANDALONE ? 'standalone' : undefined,   // the Docker image; Vercel needs nothing
  devIndicators: false,
  agentRules: false,   // this repository keeps its own CLAUDE.md
  // passports, contracts and price lists come up through server actions; Vercel accepts bodies up to 4.5 MB
  experimental: { serverActions: { bodySizeLimit: '4.4mb' }, agentUpgrade: false },
  serverExternalPackages: ['pg', 'exceljs', 'bcryptjs'],
  poweredByHeader: false,
  async headers() {
    return [
      // the pages staff work in are never framed by another site; the chat page is made to be
      { source: '/((?!chat/).*)', headers: [{ key: 'X-Frame-Options', value: 'SAMEORIGIN' }, { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' }, { key: 'X-Content-Type-Options', value: 'nosniff' }] },
      // a link with a secret in it is not for search engines, and not for the next site's logs
      { source: '/:kind(q|t|c|sp|i|u)/:token*', headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }, { key: 'Referrer-Policy', value: 'no-referrer' }] }
    ];
  }
};
export default config;
