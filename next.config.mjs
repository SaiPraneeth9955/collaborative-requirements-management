const api = new URL(process.env.NEXT_PUBLIC_CRM_API ?? 'http://localhost:27481');
const socket = `${api.protocol === 'https:' ? 'wss:' : 'ws:'}//${api.host}`;
const secondary = process.env.NEXT_PUBLIC_CRM_SECONDARY_API ? new URL(process.env.NEXT_PUBLIC_CRM_SECONDARY_API) : null;
const secondarySources = secondary ? ` ${secondary.origin} ${secondary.protocol === 'https:' ? 'wss:' : 'ws:'}//${secondary.host}` : '';
const policy = [
  "default-src 'self'", "script-src 'self' 'unsafe-inline'" + (process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''),
  "style-src 'self' 'unsafe-inline'", `connect-src 'self' ${api.origin} ${socket}${secondarySources}`,
  "img-src 'self' data:", "font-src 'self'", "object-src 'none'", "base-uri 'self'", "frame-ancestors 'none'", "form-action 'self'", "worker-src 'self'",
].join('; ');

export default {
  poweredByHeader: false,
  async headers() {
    return [{ source: '/:path*', headers: [
      { key: 'Content-Security-Policy', value: policy },
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'no-referrer' },
    ] }];
  },
};
