<?xml version="1.0" encoding="UTF-8"?>
<!-- Synthetischer Test-Bebauungsplan (frei erfunden, kein echter Plan). Koordinaten EPSG:25833, Ursprung 411000/5656000. -->
<xplan:XPlanAuszug xmlns:xplan="http://www.xplanung.de/xplangml/5/4"
    xmlns:gml="http://www.opengis.net/gml/3.2"
    xmlns:xlink="http://www.w3.org/1999/xlink"
    gml:id="GML_auszug">
  <gml:boundedBy>
    <gml:Envelope srsName="urn:ogc:def:crs:EPSG::25833">
      <gml:lowerCorner>410980 5655990</gml:lowerCorner>
      <gml:upperCorner>411080 5656040</gml:upperCorner>
    </gml:Envelope>
  </gml:boundedBy>
  <gml:featureMember>
    <xplan:BP_Plan gml:id="GML_plan">
      <xplan:name>Testquartier Am Beispielweg</xplan:name>
      <xplan:nummer>B-999</xplan:nummer>
      <xplan:raeumlicherGeltungsbereich>
        <gml:MultiSurface gml:id="GML_gb" srsName="EPSG:25833">
          <gml:surfaceMember>
            <gml:Polygon gml:id="GML_gb_p">
              <gml:exterior>
                <gml:LinearRing>
                  <gml:posList srsDimension="2">
                    410980 5655990 411080 5655990 411080 5656040 410980 5656040 410980 5655990
                  </gml:posList>
                </gml:LinearRing>
              </gml:exterior>
            </gml:Polygon>
          </gml:surfaceMember>
        </gml:MultiSurface>
      </xplan:raeumlicherGeltungsbereich>
      <xplan:rechtsstand>4000</xplan:rechtsstand>
      <xplan:inkrafttretensDatum>2019-06-14</xplan:inkrafttretensDatum>
    </xplan:BP_Plan>
  </gml:featureMember>
  <!-- WA 1: GRZ/GFZ, Z, offen, Höhen (eine absolute Angabe wird nicht übernommen) -->
  <gml:featureMember>
    <xplan:BP_BaugebietsTeilFlaeche gml:id="WA1">
      <xplan:hoehenangabe>
        <xplan:XP_Hoehenangabe>
          <xplan:hoehenbezug>2000</xplan:hoehenbezug>
          <xplan:bezugspunkt>1000</xplan:bezugspunkt>
          <xplan:hMax uom="m">12.5</xplan:hMax>
        </xplan:XP_Hoehenangabe>
      </xplan:hoehenangabe>
      <xplan:hoehenangabe>
        <xplan:XP_Hoehenangabe>
          <xplan:hoehenbezug>2000</xplan:hoehenbezug>
          <xplan:bezugspunkt>2000</xplan:bezugspunkt>
          <xplan:h uom="m">16</xplan:h>
        </xplan:XP_Hoehenangabe>
      </xplan:hoehenangabe>
      <xplan:hoehenangabe>
        <xplan:XP_Hoehenangabe>
          <xplan:hoehenbezug>1200</xplan:hoehenbezug>
          <xplan:bezugspunkt>3000</xplan:bezugspunkt>
          <xplan:hMax uom="m">131.5</xplan:hMax>
        </xplan:XP_Hoehenangabe>
      </xplan:hoehenangabe>
      <xplan:position>
        <gml:Polygon gml:id="WA1_p" srsName="EPSG:25833">
          <gml:exterior>
            <gml:LinearRing>
              <gml:posList>410980 5656000 411025 5656000 411025 5656030 410980 5656030 410980 5656000</gml:posList>
            </gml:LinearRing>
          </gml:exterior>
        </gml:Polygon>
      </xplan:position>
      <xplan:flaechenschluss>true</xplan:flaechenschluss>
      <xplan:GFZ>1.2</xplan:GFZ>
      <xplan:GRZ>0.4</xplan:GRZ>
      <xplan:Z>4</xplan:Z>
      <xplan:allgArtDerBaulNutzung>1000</xplan:allgArtDerBaulNutzung>
      <xplan:besondereArtDerBaulNutzung>1200</xplan:besondereArtDerBaulNutzung>
      <xplan:bauweise>1000</xplan:bauweise>
    </xplan:BP_BaugebietsTeilFlaeche>
  </gml:featureMember>
  <!-- MI 2: GR/GF absolut, Z zwingend, geschlossen, Geltungsbereich als gml:pos -->
  <gml:featureMember>
    <xplan:BP_BaugebietsTeilFlaeche gml:id="MI2">
      <xplan:position>
        <gml:Polygon gml:id="MI2_p" srsName="http://www.opengis.net/def/crs/EPSG/0/25833">
          <gml:exterior>
            <gml:LinearRing>
              <gml:pos>411025 5656000</gml:pos>
              <gml:pos>411080 5656000</gml:pos>
              <gml:pos>411080 5656030</gml:pos>
              <gml:pos>411025 5656030</gml:pos>
              <gml:pos>411025 5656000</gml:pos>
            </gml:LinearRing>
          </gml:exterior>
        </gml:Polygon>
      </xplan:position>
      <xplan:GF uom="m2">1800</xplan:GF>
      <xplan:GR uom="m2">600</xplan:GR>
      <xplan:Zzwingend>3</xplan:Zzwingend>
      <xplan:besondereArtDerBaulNutzung>1500</xplan:besondereArtDerBaulNutzung>
      <xplan:bauweise>2000</xplan:bauweise>
    </xplan:BP_BaugebietsTeilFlaeche>
  </gml:featureMember>
  <gml:featureMember>
    <xplan:BP_UeberbaubareGrundstuecksFlaeche gml:id="UEB1">
      <xplan:position>
        <gml:MultiSurface srsName="EPSG:25833">
          <gml:surfaceMember>
            <gml:Polygon>
              <gml:exterior>
                <gml:LinearRing>
                  <gml:posList>411005 5656005 411035 5656005 411035 5656020 411005 5656020 411005 5656005</gml:posList>
                </gml:LinearRing>
              </gml:exterior>
            </gml:Polygon>
          </gml:surfaceMember>
        </gml:MultiSurface>
      </xplan:position>
    </xplan:BP_UeberbaubareGrundstuecksFlaeche>
  </gml:featureMember>
  <gml:featureMember>
    <xplan:BP_UeberbaubareGrundstuecksFlaeche gml:id="UEB2">
      <xplan:position>
        <gml:Polygon srsName="EPSG:25833">
          <gml:exterior>
            <gml:LinearRing>
              <gml:posList>411045 5656005 411075 5656005 411075 5656025 411045 5656025 411045 5656005</gml:posList>
            </gml:LinearRing>
          </gml:exterior>
        </gml:Polygon>
      </xplan:position>
    </xplan:BP_UeberbaubareGrundstuecksFlaeche>
  </gml:featureMember>
  <gml:featureMember>
    <xplan:BP_BauGrenze gml:id="BG1">
      <xplan:position>
        <gml:LineString srsName="EPSG:25833">
          <gml:posList>411005 5656020 411035 5656020</gml:posList>
        </gml:LineString>
      </xplan:position>
    </xplan:BP_BauGrenze>
  </gml:featureMember>
  <gml:featureMember>
    <xplan:BP_BauLinie gml:id="BL1">
      <xplan:position>
        <gml:Curve srsName="EPSG:25833">
          <gml:segments>
            <gml:LineStringSegment interpolation="linear">
              <gml:posList>411005 5656005 411020 5656005</gml:posList>
            </gml:LineStringSegment>
            <gml:LineStringSegment interpolation="linear">
              <gml:posList>411020 5656005 411035 5656005</gml:posList>
            </gml:LineStringSegment>
          </gml:segments>
        </gml:Curve>
      </xplan:position>
    </xplan:BP_BauLinie>
  </gml:featureMember>
  <gml:featureMember>
    <xplan:BP_StrassenVerkehrsFlaeche gml:id="STR1">
      <xplan:position>
        <gml:Polygon srsName="EPSG:25833">
          <gml:exterior>
            <gml:LinearRing>
              <gml:posList>410980 5655990 411080 5655990 411080 5656000 410980 5656000 410980 5655990</gml:posList>
            </gml:LinearRing>
          </gml:exterior>
        </gml:Polygon>
      </xplan:position>
    </xplan:BP_StrassenVerkehrsFlaeche>
  </gml:featureMember>
</xplan:XPlanAuszug>
