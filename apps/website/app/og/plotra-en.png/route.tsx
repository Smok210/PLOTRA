import { ogBild } from '@/komponenten/blog/ogBild';

export const dynamic = 'force-static';

export function GET() {
  return ogBild('From plot to potential.', 'Massing, feasibility and parametric floor plans');
}
