import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // PDF.js loads its worker relative to the installed package at runtime.
  // Bundling it relocates that lookup into .next/server/chunks.
  serverExternalPackages: ['pdfjs-dist'],
  outputFileTracingIncludes: {
    '/api/internal/ngx-eod': ['node_modules/pdfjs-dist/package.json', 'node_modules/pdfjs-dist/legacy/build/pdf.mjs', 'node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', 'node_modules/pdfjs-dist/standard_fonts/**/*', 'node_modules/@napi-rs/canvas/**/*', 'node_modules/@napi-rs/canvas-*/**/*'],
    '/api/internal/ngx-late-history': ['node_modules/pdfjs-dist/package.json', 'node_modules/pdfjs-dist/legacy/build/pdf.mjs', 'node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', 'node_modules/pdfjs-dist/standard_fonts/**/*', 'node_modules/@napi-rs/canvas/**/*', 'node_modules/@napi-rs/canvas-*/**/*'],
    '/api/internal/ngx-eod/manual': ['node_modules/pdfjs-dist/package.json', 'node_modules/pdfjs-dist/legacy/build/pdf.mjs', 'node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', 'node_modules/pdfjs-dist/standard_fonts/**/*', 'node_modules/@napi-rs/canvas/**/*', 'node_modules/@napi-rs/canvas-*/**/*'],
    '/api/internal/ngx-history': ['node_modules/pdfjs-dist/package.json', 'node_modules/pdfjs-dist/legacy/build/pdf.mjs', 'node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', 'node_modules/pdfjs-dist/standard_fonts/**/*', 'node_modules/@napi-rs/canvas/**/*', 'node_modules/@napi-rs/canvas-*/**/*'],
    '/api/internal/ngx-history/owner': ['node_modules/pdfjs-dist/package.json', 'node_modules/pdfjs-dist/legacy/build/pdf.mjs', 'node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', 'node_modules/pdfjs-dist/standard_fonts/**/*', 'node_modules/@napi-rs/canvas/**/*', 'node_modules/@napi-rs/canvas-*/**/*'],
    '/api/internal/ngx-history/recovery': ['node_modules/pdfjs-dist/package.json', 'node_modules/pdfjs-dist/legacy/build/pdf.mjs', 'node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', 'node_modules/pdfjs-dist/standard_fonts/**/*', 'node_modules/@napi-rs/canvas/**/*', 'node_modules/@napi-rs/canvas-*/**/*'],
    '/api/internal/fundamentals/primary': ['node_modules/pdfjs-dist/package.json', 'node_modules/pdfjs-dist/legacy/build/pdf.mjs', 'node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', 'node_modules/pdfjs-dist/standard_fonts/**/*', 'node_modules/@napi-rs/canvas/**/*', 'node_modules/@napi-rs/canvas-*/**/*'],
    '/api/internal/stage5': ['node_modules/pdfjs-dist/package.json', 'node_modules/pdfjs-dist/legacy/build/pdf.mjs', 'node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', 'node_modules/pdfjs-dist/standard_fonts/**/*', 'node_modules/@napi-rs/canvas/**/*', 'node_modules/@napi-rs/canvas-*/**/*'],
    '/market-setup': ['node_modules/pdfjs-dist/package.json', 'node_modules/pdfjs-dist/legacy/build/pdf.mjs', 'node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', 'node_modules/pdfjs-dist/standard_fonts/**/*', 'node_modules/@napi-rs/canvas/**/*', 'node_modules/@napi-rs/canvas-*/**/*'],
    '/market-import': ['node_modules/pdfjs-dist/package.json', 'node_modules/pdfjs-dist/legacy/build/pdf.mjs', 'node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', 'node_modules/pdfjs-dist/standard_fonts/**/*', 'node_modules/@napi-rs/canvas/**/*', 'node_modules/@napi-rs/canvas-*/**/*'],
  },
  async headers() {
    return [{ source: '/:path*', headers: [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
    ] }];
  },
};
export default nextConfig;
