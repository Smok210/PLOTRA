import { rssFeed } from '@/inhalt/feed';

export const dynamic = 'force-static';

export function GET() {
  return new Response(rssFeed('de'), { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8' } });
}
