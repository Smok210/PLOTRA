/** Schematisches Präsentationsblatt, A3 quer. Die Schrift skaliert mit der Blattbreite. */
export function Blatt() {
  return (
    <div className="blatt" role="img" aria-label="Schematisches Präsentationsblatt im Format A3 quer mit Isometrie, Lageplan, Kennzahlen und Schriftfeld. Beispielwerte.">
        <div className="blatt__innen" aria-hidden="true">
          <div className="blatt__plan"><img src="/img/plan-isometrie.svg" width="686" height="430" alt="" /></div>
          <div className="blatt__seite">
            <img src="/img/schritt-baukoerper.svg" width="312" height="224" alt="" />
            <dl className="blatt__werte">
              <dt>Grundstück</dt><dd>2.400 m²</dd>
              <dt>GRZ</dt><dd>0,43</dd>
              <dt>GFZ</dt><dd>1,8</dd>
              <dt>BGF</dt><dd>4.314 m²</dd>
              <dt>WE</dt><dd>42</dd>
              <dt>Stellplätze</dt><dd>34</dd>
            </dl>
          </div>
          <div className="blatt__fuss"><span><img src="/brand/plotra_symbol.svg" alt="" />Beispielgrundstück · Variante A</span><span>Blatt 1 · A3</span></div>
        </div>
      </div>
  );
}
