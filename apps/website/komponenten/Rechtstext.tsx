/** Rahmen für Rechtstexte (Impressum, Datenschutz): Seitenkopf und schlichter Fließtext. */
export function Rechtstext({ titel, stand, children }: { titel: string; stand?: string; children: React.ReactNode }) {
  return (
    <section className="seitenkopf rechtstext">
      <div className="rahmen">
        <div className="seitenkopf__text">
          <h1 className="hauptzeile">{titel}</h1>
          {stand ? <p className="rechtstext__stand">Stand: {stand}</p> : null}
        </div>
        <div className="rechtstext__inhalt">{children}</div>
      </div>
    </section>
  );
}
