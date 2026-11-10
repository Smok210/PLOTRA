import type { MetadataRoute } from 'next';
import { SUCHMASCHINEN_FREIGEGEBEN, WEBSITE_URL } from '@/inhalt/seiten';

export const dynamic = 'force-static';

export default function robots(): MetadataRoute.Robots {
  // Vorabversion: Crawlen erlaubt, damit Suchmaschinen das noindex (Meta-Tag + X-Robots-Tag) sehen; keine Sitemap
  if (!SUCHMASCHINEN_FREIGEGEBEN) return { rules: { userAgent: '*', allow: '/' } };
  return { rules: { userAgent: '*', allow: '/' }, sitemap: `${WEBSITE_URL}/sitemap.xml` };
}
