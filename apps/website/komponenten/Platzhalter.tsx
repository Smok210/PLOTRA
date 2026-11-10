/** Schlichte Seite für Bereiche, deren Inhalt noch aussteht. */
export function Platzhalter({ titel, satz }: { titel: string; satz?: string }) {
  return (
    <section className="seitenkopf platzhalter-seite">
      <div className="rahmen">
        <div className="seitenkopf__text">
          <h1 className="hauptzeile">{titel}</h1>
          <p className="vorspann">{satz ?? 'Diese Seite ist in Vorbereitung.'}</p>
          <a className="textlink" href="/">Zur Startseite</a>
        </div>
      </div>
    </section>
  );
}
