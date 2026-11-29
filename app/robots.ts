import type { MetadataRoute } from 'next';

export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: '*', allow: '/', disallow: ['/api', '/portfolio', '/paper/mine', '/goal', '/screens', '/market-import', '/market-setup', '/rules', '/users', '/auth', '/login'] } };
}
