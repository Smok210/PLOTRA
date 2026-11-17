'use client';

import { useState } from 'react';
import { Ic } from '../Ic';

/*
 * Kernbeweis 2: Prüfung nach Landesbauordnung. Die drei Profile der App (packages/floorplan/src/data/state-profiles.json)
 * rechnen Abstandsflächen gleich (0,4 H, mind. 3 m) und ziehen die Hochhausgrenze bei 22 m; der Umschalter wechselt nur
 * Profil und Fundstelle. Die Ergebnisse sind die des Beispiels in Dresden (SächsBO) und bleiben beim Umschalten stehen.
 * Die Kartenbilder sind Ausschnitte der App-Aufnahmen public/img/ui/{grundstueck,laerm,hochwasser}.jpg
 * (gleiche Kamera, Ausschnitt x 360–1580, y 70–800). „Erkannt“ folgt der Staging-Aufnahme
 * plotra_website/staging_aufnahmen_2026-11-17/05a-grundrisse-landesrecht-laerm-wind.jpg (Landesrecht aus dem Standort, Lärmkarte, DWD-Windrose).
 */
type Profil = { id: string; kurz: string; name: string; land: string; abstand: string; hochhaus: string };
const PROFILE: Profil[] = [
  { id: 'sn', kurz: 'SächsBO', name: 'Sächsische Bauordnung', land: 'Grundstücke in Sachsen', abstand: '§ 6 SächsBO', hochhaus: '§ 2 Abs. 4 Nr. 1 SächsBO' },
  { id: 'by', kurz: 'BayBO', name: 'Bayerische Bauordnung', land: 'Grundstücke in Bayern', abstand: 'Art. 6 BayBO', hochhaus: 'Art. 2 Abs. 4 Nr. 1 BayBO' },
  { id: 'mbo', kurz: 'MBO', name: 'Musterbauordnung', land: 'alle übrigen Länder, als Rückfall', abstand: '§ 6 MBO', hochhaus: '§ 2 Abs. 4 Nr. 1 MBO' },
];

type Ebene = { id: string; name: string; quelle: string; bild: string; alt: string };
const EBENEN: Ebene[] = [
  { id: 'laerm', name: 'Straßenlärm Lden', quelle: 'bundesweit · Umweltbundesamt', bild: '/img/start/ebene-laerm.jpg', alt: 'Karte Straßenlärm Lden über der 3D-Umgebung: laute Bänder entlang der Straßen, ruhigere Flächen im Blockinneren' },
  { id: 'hochwasser', name: 'Hochwassergefahrenflächen', quelle: 'bundesweit · BfG', bild: '/img/start/ebene-hochwasser.jpg', alt: 'Karte Hochwassergefahrenflächen: blaue Flächen westlich des Grundstücks' },
];
const OHNE = { bild: '/img/start/ebene-grundstueck.jpg', alt: 'Das Grundstück Leipziger Straße 1 in der 3D-Umgebung, ohne Kartenebene' };

export function Baurecht() {
  const [profil, setProfil] = useState(0);
  const [ebene, setEbene] = useState<string | null>('laerm');
  const p = PROFILE[profil];
  const beispiel = profil === 0;

  return (
    <section className="st st--salbei" aria-labelledby="st-baurecht">
      <div className="st-kopf">
        <h2 className="st-titel" id="st-baurecht">24 Abstandsflächen geprüft, 0 m² Konflikt.</h2>
        <div className="st-rechts">
          <p className="st-satz">PLOTRA erkennt die Bauordnung aus dem Standort und prüft danach. Die Lärmkarte entscheidet mit, wohin die Schlafräume zeigen, die Windrose, wohin die Balkone.</p>
          <a className="st-link" href="/produkt/auswerten/">Prüfungen ansehen <Ic n="pfeil" k="ic--klein" /></a>
        </div>
      </div>

      <div className="br">
        <div className="br-leiste" aria-hidden="true">
          <span className="br-leiste__titel">Leipziger Straße 1, Dresden <i>·</i> Variante 1</span>
          <span className="br-leiste__schritt">Auswerten</span>
        </div>
        <div className="br-koerper">
          <div className="br-pruef">
            <div className="br-erkannt">
              <p className="br-erkannt__kopf">Erkannt</p>
              <dl>
                <div><dt id="br-landesrecht">Landesrecht</dt><dd>{beispiel ? 'SächsBO (aus dem Standort)' : `${p.kurz} (geändert)`}</dd></div>
                <div><dt>Straßenlärm</dt><dd>aus der Lärmkarte</dd></div>
                <div><dt>Hauptwindrichtung</dt><dd>aus Westen, Windrose DWD Dresden-Klotzsche</dd></div>
              </dl>
            </div>
            <div className="br-segment" role="radiogroup" aria-labelledby="br-landesrecht">
              {PROFILE.map((x, i) => (
                <button key={x.id} type="button" role="radio" aria-checked={i === profil} onClick={() => setProfil(i)}>{x.kurz}</button>
              ))}
            </div>
            <p className="br-profil" aria-live="polite">
              <b>{p.name}</b>
              <span>{p.land}</span>
            </p>

            <div className="br-protokoll">
              <p className="br-protokoll__kopf">
                <span>Prüfprotokoll</span>
                <span className="br-protokoll__stand">{beispiel ? 'Beispiel Dresden' : 'Werte: Beispiel Dresden, SächsBO'}</span>
              </p>
              <ol>
                <li>
                  <span className="br-status br-status--ok" aria-label="eingehalten" />
                  <div>
                    <p className="br-regel">Abstandsflächen <code>0,4 H, mind. 3 m</code></p>
                    <p className="br-wert">24 geprüft · Konfliktfläche 0 m²</p>
                    <p className="br-quelle">{p.abstand}</p>
                  </div>
                </li>
                <li>
                  <span className="br-status br-status--ok" aria-label="angewandt" />
                  <div>
                    <p className="br-regel">Lärm <code>Straßenlärm Lden</code></p>
                    <p className="br-wert">Schlafräume zur ruhigen Seite</p>
                    <p className="br-quelle">Lärmkarte des Umweltbundesamts</p>
                  </div>
                </li>
                <li>
                  <span className="br-status br-status--hinweis" aria-label="Hinweis" />
                  <div>
                    <p className="br-regel">Hochhausgrenze <code>22 m</code></p>
                    <p className="br-wert">5 Geschosse, weit darunter</p>
                    <p className="br-quelle">{p.hochhaus}</p>
                  </div>
                </li>
              </ol>
            </div>
          </div>

          <div className="br-karte">
            {[OHNE, ...EBENEN].map((e, i) => {
              const an = i === 0 ? ebene === null : ebene === (e as Ebene).id;
              return <img key={e.bild} src={e.bild} width={1220} height={730} loading="lazy" alt={an ? e.alt : ''} aria-hidden={an ? undefined : true} data-an={an ? '' : undefined} />;
            })}
            <div className="br-ebenen">
              <p className="br-ebenen__kopf">Kartenebenen</p>
              {EBENEN.map((e) => (
                <button key={e.id} type="button" role="switch" aria-checked={ebene === e.id} onClick={() => setEbene(ebene === e.id ? null : e.id)}>
                  <span className="br-kipp" aria-hidden="true" />
                  <span className="br-ebenen__name">{e.name}<small>{e.quelle}</small></span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
