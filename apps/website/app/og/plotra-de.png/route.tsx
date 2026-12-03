import { ogBild } from '@/komponenten/blog/ogBild';

export const dynamic = 'force-static';

export function GET() {
  return ogBild('Was passt auf dieses Grundstück?', 'Bebauungsstudie, Baurecht und Grundrisse – Blog und Glossar');
}
