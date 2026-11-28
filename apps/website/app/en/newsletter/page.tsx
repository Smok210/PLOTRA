import type { Metadata } from 'next';
import { NewsletterFormular } from '@/komponenten/newsletter/NewsletterFormular';

export const metadata: Metadata = {
  title: 'Newsletter',
  description: 'New PLOTRA features and articles on feasibility studies and building regulations – at most about once a month, unsubscribe any time.',
  alternates: { canonical: '/en/newsletter/', languages: { de: '/newsletter/' } },
};

/* Newsletter sign-up (double opt-in via the app, see komponenten/newsletter) */
export default function Page() {
  return (
    <>
      <section className="seitenkopf" data-ton="dunkel">
        <div className="rahmen">
          <div className="seitenkopf__text">
            <h1 className="hauptzeile">Newsletter</h1>
            <p className="vorspann">What is new in PLOTRA and what we learn about feasibility studies, setbacks and floor plans.</p>
          </div>
        </div>
      </section>
      <section className="newsletter-koerper">
        <div className="rahmen"><NewsletterFormular lang="en" /></div>
      </section>
    </>
  );
}
