import type { MetadataRoute } from 'next';
import { getSiteUrl } from '@/lib/siteUrl';

export default function robots(): MetadataRoute.Robots {
  const siteUrl = getSiteUrl();

  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/api/runs', '/api/testcases', '/api/organizer-audit'],
    },
    sitemap: `${siteUrl}/sitemap.xml`,
  };
}
