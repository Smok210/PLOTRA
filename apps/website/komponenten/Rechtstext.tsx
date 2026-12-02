import { Kornlicht } from './farbfeld/Kornlicht';
/** Rahmen für Rechtstexte (Impressum, Datenschutz): dunkler Seitenkopf wie alle Seiten, darunter schlichter Fließtext. */
export function Rechtstext({ titel, stand, children }: { titel: string; stand?: string; children: React.ReactNode }) {
  return (
    <>
      <section className="seitenkopf rechtstext" data-ton="dunkel">
        <Kornlicht radius={460} staerke={0.8} start={[0.75, 0.35]} />
        <div className="rahmen">
          <div className="seitenkopf__text">
            <h1 className="hauptzeile">{titel}</h1>
            {stand ? <p className="rechtstext__stand">Stand: {stand}</p> : null}
          </div>
        </div>
      </section>
      <section className="rechtstext-koerper">
        <div className="rahmen">
          <div className="rechtstext__inhalt">{children}</div>
        </div>
      </section>
    </>
  );
}
