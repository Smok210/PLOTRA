import { ogBild } from '@/komponenten/blog/ogBild';

export const dynamic = 'force-static';

export function GET() {
  return ogBild('Sehen, was ein Grundstück kann.', 'Bebauungsstudie, Baurecht und Grundrisse – Blog und Glossar');
}
