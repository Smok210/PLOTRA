import type { Metadata } from 'next';
import { Ic } from '@/komponenten/Ic';
import { Kopfband } from '@/komponenten/Produkt';
import { TARIFE_EN as TARIFE } from '@/inhalt/tarife';

export const metadata: Metadata = {
  title: 'Pricing',
  description: 'PLOTRA plans: Free with one project, Pro for €79 per month with all exports, Studio for €249 per month with furnished floor plans, Enterprise on request.',
  alternates: { languages: { de: '/preise/', en: '/en/pricing/' } },
};

/* Englische Preisseite (29.11.2026), Aufbau und Werte wie /preise/. Gleich halten mit (de)/preise/page.tsx und
   apps/web/src/pages/Plans.svelte (App-Tarifseite), 02.12.2026. */
type Zeile = [string, (boolean | string)[]];
const VERGLEICH: [string, Zeile[]][] = [
  ['Scope', [['Projects', ['1', 'unlimited', 'unlimited', 'unlimited']], ['Credits', ['50 per month', '1,000 per month', '2,500 per month', 'custom']]]],
  ['Steps', [
    ['Plot: address, parcels, 3D surroundings', [true, true, true, true]],
    ['Environmental data: noise, sunlight, hazards', [false, true, true, true]],
    ['Massing: generator, building types', [true, true, true, true]],
    ['Review: statistics, setback areas, sun', [true, true, true, true]],
    ['Floor plans: generated, furnished, pre-checked', [false, false, true, true]],
    ['AI renderings and AI assistant', [true, true, true, true]],
  ]],
  ['Output', [
    ['Presentation sheets A3 and A4 as PDF', [false, true, true, true]],
    ['PNG and short report', [false, true, true, true]],
    ['DXF, SVG, Rhino 3DM, OBJ, GLB', [false, true, true, true]],
    ['IFC (BIM) and XLSX', [false, true, true, true]],
  ]],
  ['Practice', [
    ['Teamwork', [false, true, true, true]],
    ['SSO', [false, false, false, true]],
    ['Personal support', [false, false, false, true]],
    ['Custom data connections', [false, false, false, true]],
  ]],
];

function Zelle({ w }: { w: boolean | string }) {
  if (w === true) return <Ic n="haken" k="s-pt-ja" label="included" />;
  if (w === false) return <span className="s-pt-nein" role="img" aria-label="not included"></span>;
  return <>{w}</>;
}

export default function Pricing() {
  return (
    <>
      <Kopfband titel="Start for free." satz="Free with one project and 50 credits per month. Pro for €79 with all exports, Studio for €249 with furnished, pre-checked floor plans.">
        <div className="s-tf">
          {TARIFE.map((t) => (
            <section key={t.name} className={t.pro ? 's-tf-spalte s-tf-spalte--wahl' : 's-tf-spalte'} aria-labelledby={`tarif-${t.name}`}>
              <h2 className="s-tf-name" id={`tarif-${t.name}`}>{t.name}{t.pro ? <span className="s-tf-abzeichen">with floor plans</span> : null}</h2>
              <p className="s-tf-satz">{t.satz}</p>
              <div className="s-tf-preiszeile"><p className={t.preis.startsWith('€') ? 's-tf-preis' : 's-tf-preis s-tf-preis--text'}>{t.preis}{t.preis.startsWith('€') && t.preis !== '€0' ? <small>per month</small> : null}</p></div>
              <a className={t.pro ? 's-tf-knopf s-tf-knopf--haupt' : 's-tf-knopf'} href={t.href}>{t.knopf}</a>
              <dl className="s-tf-eckdaten">{t.eckdaten.map(([n, w]) => <div key={n}><dt>{n}</dt><dd data-leer={w === '–' ? '' : undefined}>{w === '–' ? <span role="img" aria-label="not included">–</span> : w}</dd></div>)}</dl>
            </section>
          ))}
        </div>
      </Kopfband>

      <section className="s-ab">
        <div className="s-ab-innen">
          <div className="s-ab-kopf"><h2 className="s-ab-titel">Plans compared</h2></div>
          <p className="s-pt-hinweis" aria-hidden="true">Swipe the table sideways<Ic n="pfeil" /></p>
          <div className="s-pt-rolle" tabIndex={0} role="region" aria-label="Plans compared, scrolls sideways">
            <table className="s-pt">
              <thead>
                <tr><th scope="col"><span className="nur-vorlesen">Feature</span></th>{TARIFE.map((t) => <th scope="col" key={t.name} data-pro={t.pro ? '' : undefined}>{t.name}</th>)}</tr>
              </thead>
              {VERGLEICH.map(([gruppe, zeilen]) => (
                <tbody key={gruppe}>
                  <tr className="s-pt-gruppe"><th scope="colgroup" colSpan={5}>{gruppe}</th></tr>
                  {zeilen.map(([name, werte]) => (
                    <tr key={name}><th scope="row">{name}</th>{werte.map((w, i) => <td key={i} data-pro={i === 2 ? '' : undefined}><Zelle w={w} /></td>)}</tr>
                  ))}
                </tbody>
              ))}
            </table>
          </div>
        </div>
      </section>

      <section className="s-ab s-ab--ruhig">
        <div className="s-ab-innen s-ab-innen--fragen">
          <div className="s-ab-kopf"><h2 className="s-ab-titel">Questions about the plans</h2></div>
          <div className="s-fr">
            <details><summary>Do I need to install anything?<Ic n="plus" /></summary><p>No. PLOTRA runs in the browser.</p></details>
            <details><summary>Which countries does the building law check cover?<Ic n="plus" /></summary><p>Germany only for now. PLOTRA checks against the building code of the German state the plot is in.</p></details>
            <details><summary>What is a credit?<Ic n="plus" /></summary><p>Credits pay for the computing work in PLOTRA: generating floor plans costs 2 credits per building, an AI rendering 3, a message to the assistant 1, a saved scenario 1.</p></details>
            <details><summary>When do new credits arrive?<Ic n="plus" /></summary><p>On the Free plan, 50 new credits at the start of every month. On Pro (1,000) and Studio (2,500) at the start of every billing period.</p></details>
            <details><summary>What can I export?<Ic n="plus" /></summary><p>On Pro and Studio: presentation sheets in A3 and A4 as PDF, short report, PNG, DXF, SVG, Rhino 3DM, OBJ, GLB, IFC and XLSX. The Free plan has no export.</p></details>
            <details><summary>Which plan includes floor plans?<Ic n="plus" /></summary><p>Studio and above, with a 7-day trial on an annual plan. Plot, massing and review are already included in Free; environmental data and exports start with Pro.</p></details>
            <details><summary>What does Enterprise cost?<Ic n="plus" /></summary><p>Enterprise has no list price. We agree credits, SSO sign-in and data connections with you: <a href="mailto:hello@plotra.ai">hello@plotra.ai</a>.</p></details>
          </div>
        </div>
      </section>
    </>
  );
}
