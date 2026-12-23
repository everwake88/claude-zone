import type { NextConfig } from 'next';

const config: NextConfig = {
  agentRules: false,   // this repository keeps its own CLAUDE.md
  // the payroll sheet is uploaded through a server action; Vercel accepts request bodies up to 4.5 MB
  experimental: { serverActions: { bodySizeLimit: '4mb' }, agentUpgrade: false },
  serverExternalPackages: ['pg', 'exceljs'],
  poweredByHeader: false
};
export default config;
