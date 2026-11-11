// Map-layer catalogue for GET /api/mapbox/layer (53 entries).
// Je Eintrag: layerId, Name, Quelle, serviceType, isLive, Kategorie, maxBounds, Dienst-URL + Parameter, Beschreibung
// (auf die ersten 100 Zeichen gekürzt).
// Abgeleitet: attribution „© <Quelle>“, webpageUrl = Dienst-Origin bzw.
// Upstream der zwei PLOTRA-Proxy-Layer (BfN, BfS).
import type { AppConfig } from '../config.js';

export type LayerCategory =
  | 'Administrative'
  | 'Building'
  | 'Risk'
  | 'Noise'
  | 'GroundCoverage'
  | 'Infrastructure'
  | 'Cultural'
  | 'Recreational'
  | 'ProtectionAreas'
  | 'Geological'
  | 'Demographic'
  | 'Topographic'
  | 'Other'
  | 'Uploaded';

export interface CatalogLayer {
  serviceUrl: string;
  layerId: string;
  layerName: string;
  layerType: 'NATIVE' | 'CUSTOM' | 'WMS' | 'OGC_API';
  layerDataSource: string;
  maxBounds: [number, number, number, number];
  isLive: boolean;
  serviceType: 'WMS' | 'WMTS' | 'OGC_API';
  metadata: {
    description: string;
    country: string;
    category: LayerCategory;
    attribution: string;
    license: string;
    termsUrl?: string;
    isoCountryCode: string;
    webpageUrl: string;
    previewUrl?: string;
  };
}

const SAXONY: [number, number, number, number] = [11.8, 50.1, 15.1, 51.7];
const GERMANY: [number, number, number, number] = [6, 47.4, 15.1, 55];
const EUROPE: [number, number, number, number] = [-32.3, 34.2, 24.6, 70.1];
const GLOBAL: [number, number, number, number] = [-180, -90, 180, 90];

/** WMS 1.3.0 GetMap template. */
const wms = (base: string, layers: string, extra = '') =>
  `${base}?request=GetMap&version=1.3.0&bbox={bbox-epsg-3857}&layers=${layers}&crs=EPSG:3857&service=wms&width=256&height=256&format=image/png&transparent=true&styles=${extra}`;
/** ArcGIS REST export template (serviceType WMTS in the catalogue). */
const arcgis = (base: string, show?: string) =>
  `${base}?${show ? `layers=show:${show}&` : ''}bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=256,256&format=png32&transparent=true&f=image`;

type Row = [
  id: string,
  name: string,
  source: string,
  serviceType: 'WMS' | 'WMTS',
  bounds: [number, number, number, number],
  category: LayerCategory,
  url: string,
  description: string,
  country: [string, string],
];

const DE: [string, string] = ['Germany', 'DE'];
const EU: [string, string] = ['Europe', 'EU'];
const WORLD: [string, string] = ['Global', 'GLOBAL'];
const UBA = 'https://datahub.uba.de/server/services/VeLa/LK/MapServer/WMSServer';
const NASA = 'https://gibs.earthdata.nasa.gov/wms/epsg3857/best/wms.cgi';
const EEA_NOISE = 'https://noise.discomap.eea.europa.eu/arcgis/rest/services/noiseStoryMap';
const CLMS = 'https://image.discomap.eea.europa.eu/arcgis/services';
const EFAS = 'https://european-flood.emergency.copernicus.eu/api/wms/';

function rows(base: string): Row[] {
  const proxy = (id: string, rest: string) => `${base}/proxy/mapbox-layer/${id}/${rest}`;
  return [
    ['saxony-cadastral-parcels', 'Saxony Parcels', 'GEOSN', 'WMS', SAXONY, 'Administrative', wms('https://geodienste.sachsen.de/wms_geosn_flurstuecke/guest', 'Flurstueck'), 'Saxony cadastral parcels (Flurstueck) from GEOSN.', DE],
    ['germany-protected-areas', 'Germany Protected Areas', 'BfN', 'WMS', GERMANY, 'ProtectionAreas', wms(proxy('germany-protected-areas', 'ogc/wms/schutzgebiet'), 'Naturschutzgebiete,Nationalparke,Fauna_Flora_Habitat_Gebiete,Vogelschutzgebiete'), 'Protected areas (Schutzgebiete): nature reserves, national parks, Fauna-Flora-Habitat sites and bird…', DE],
    ['germany-soil-buk1000', 'Germany Soil Overview (BÜK1000)', 'BGR', 'WMS', GERMANY, 'Geological', wms('https://services.bgr.de/wms/boden/buek1000de/', '0'), 'National soil-type overview map at 1:1,000,000 — coarse, useful for a first-pass buildability/geotec…', DE],
    ['germany-road-noise-lden', 'Germany Road Noise (Lden)', 'Umweltbundesamt', 'WMS', GERMANY, 'Noise', wms(UBA, '30'), 'Strategic road traffic noise, day-evening-night level (Lden), for major roads across all of Germany.', DE],
    ['germany-road-noise-night', 'Germany Road Noise (Night)', 'Umweltbundesamt', 'WMS', GERMANY, 'Noise', wms(UBA, '29'), 'Strategic road traffic noise at night (Lnight) for major roads across all of Germany.', DE],
    ['germany-rail-noise-lden', 'Germany Rail Noise (Lden)', 'Umweltbundesamt', 'WMS', GERMANY, 'Noise', wms(UBA, '23'), 'Strategic railway noise, day-evening-night level (Lden), for the main rail network across all of Ger…', DE],
    ['germany-industry-noise-lden', 'Germany Industry Noise (Lden)', 'Umweltbundesamt', 'WMS', GERMANY, 'Noise', wms(UBA, '9'), 'Strategic industrial noise (Lden) in agglomerations. Sparse — only mapped around larger industrial s…', DE],
    ['germany-nitrogen-deposition', 'Germany Nitrogen Deposition', 'Umweltbundesamt', 'WMS', GERMANY, 'Risk', wms('https://datahub.uba.de/server/services/Lu/Hintergrundbelastungsdaten_Stickstoff/MapServer/WMSServer', '0'), 'Average total nitrogen deposition 2017–2019 across Germany. Used when assessing whether a developmen…', DE],
    ['germany-groundwater-recharge', 'Germany Groundwater Recharge', 'Umweltbundesamt', 'WMS', GERMANY, 'Geological', wms('https://datahub.uba.de/server/services/Wa/GWN/MapServer/WMSServer', '10'), 'Modelled groundwater recharge 1991–2020 (mGROWA) across Germany, relevant for infiltration capacity…', DE],
    ['saxony-regional-planning-settlement', 'Saxony Regional Plans', 'Regionale Planungsverbände Sachsen', 'WMS', SAXONY, 'Administrative', wms('https://geodienste.sachsen.de/wms_rpv_siedlungsstruktur/guest', 'regionaler_gruenzug'), 'Priority and reserved areas from the Saxon regional plans, covering settlement structure, green belt…', DE],
    ['saxony-lep-2013', 'Saxony State Development Plan', 'SMI Sachsen', 'WMS', SAXONY, 'Administrative', wms('https://geodienste.sachsen.de/wms_smi_lep2013_Raumstruktur/guest', 'Raumkategorien'), 'The Saxon state development plan 2013 (Landesentwicklungsplan): spatial categories, central places,…', DE],
    ['saxony-flood-hazard', 'Saxony Flood Hazard', 'LfULG Sachsen', 'WMTS', SAXONY, 'Risk', arcgis('https://luis.sachsen.de/arcgis/rest/services/wasser/hochwassergefaehrdung/MapServer/export', '8'), 'Flood hazard areas for 20/25, 50, 100 and 200/300-year floods and extreme floods along the Elbe and…', DE],
    ['saxony-soil-geology', 'Saxony Soil and Geology Maps', 'LfULG Sachsen', 'WMTS', SAXONY, 'Geological', arcgis('https://luis.sachsen.de/arcgis/rest/services/boden/bk50/MapServer/export', '0'), 'Soil map at 1:50,000 and geological map at 1:25,000 with Quaternary and pre-Quaternary units and fau…', DE],
    ['germany-rail-noise-eba', 'Germany Railway Noise (EBA)', 'Eisenbahn-Bundesamt', 'WMS', GERMANY, 'Noise', wms('https://geoinformation.eisenbahn-bundesamt.de/wms/isophonen', 'isophonen_kombiniert_lden'), 'Railway noise contours by day-evening-night (Lden) and night (Lnight) for the federal rail network,…', DE],
    ['germany-flood-hazard-bfg', 'Germany Flood Hazard and Risk', 'BfG', 'WMS', GERMANY, 'Risk', wms('https://geoportal.bafg.de/arcgis1/services/INSPIRE/NZ/MapServer/WMSServer', 'NZ.HazardArea'), 'Flood hazard areas, flood risk zones and observed flood events reported under the EU Floods Directiv…', DE],
    ['germany-water-protection-areas-bfg', 'Germany Water Protection Areas', 'BfG', 'WMS', GERMANY, 'ProtectionAreas', wms('https://geoportal.bafg.de/arcgis3/services/WFD/WSG/MapServer/WMSServer', '1'), 'Drinking-water and mineral spring protection areas (Wasserschutzgebiete) aggregated nationally, with…', DE],
    ['saxony-noise-mapping', 'Saxony Noise Maps 2022', 'LfULG Sachsen', 'WMTS', SAXONY, 'Noise', arcgis('https://luis.sachsen.de/arcgis/rest/services/laerm/laermkartierung/MapServer/export', '4,55,37'), 'Strategic noise maps 2022 for main roads, trams and airports by day-evening-night (Lden) and night (…', DE],
    ['germany-heavy-rain-hazard', 'Germany Heavy Rain Hazard', 'BKG', 'WMS', GERMANY, 'Risk', wms('https://sgx.geodatenzentrum.de/wms_starkregen', 'tiefe_extrem'), 'Indicative heavy rain hazard map with water depth, flow speed and flow direction for exceptional and…', DE],
    ['germany-rail-network-eba', 'Germany Rail Network', 'Eisenbahn-Bundesamt', 'WMS', GERMANY, 'Infrastructure', wms('https://geoinformation.eisenbahn-bundesamt.de/wms/verkehrsweg', 'verkehrsweg_r4'), 'The national railway network (federal railway lines) from the Federal Railway Authority.', DE],
    ['saxony-water-protection-areas', 'Saxony Water Protection Areas', 'LfULG Sachsen', 'WMTS', SAXONY, 'ProtectionAreas', arcgis('https://luis.sachsen.de/arcgis/rest/services/wasser/wasserschutzgebiete/MapServer/export', '0'), 'Drinking-water protection areas for groundwater, rivers and reservoirs, and mineral spring protectio…', DE],
    ['saxony-seveso-sites', 'Saxony Major Accident Hazard Plants', 'LfULG Sachsen', 'WMTS', SAXONY, 'Risk', arcgis('https://luis.sachsen.de/arcgis/rest/services/luft/betriebsbereiche_wms/MapServer/export', '0,1,2,3'), 'Upper and lower tier establishments under the Seveso Directive on major accident hazards, including…', DE],
    ['germany-radon-bfs', 'Germany Radon', 'Bundesamt für Strahlenschutz', 'WMS', GERMANY, 'Risk', wms(proxy('germany-radon-bfs', 'geoserver-public/opendata/wms'), 'radonpotential'), 'Radon precautionary areas, where radon protection measures are required in new buildings, plus radon…', DE],
    ['germany-noise-mapping-uba', 'Germany Agglomeration and Air Noise', 'Umweltbundesamt', 'WMS', GERMANY, 'Noise', wms(UBA, '27'), 'Strategic noise maps for roads, railways and industry in agglomerations and for major airports, by d…', DE],
    ['saxony-flood-zones', 'Saxony Flood Areas', 'LfULG Sachsen', 'WMTS', SAXONY, 'Risk', arcgis('https://luis.sachsen.de/arcgis/rest/services/wasser/ueg_uegef/MapServer/export'), 'Legally designated flood areas (festgesetzte Überschwemmungsgebiete) and areas at risk of flooding (…', DE],
    ['germany-geology-guek250', 'Germany Geological Map (GÜK250)', 'BGR', 'WMS', GERMANY, 'Geological', wms('https://services.bgr.de/arcgis/services/geologie/guek250/MapServer/WMSServer', '1'), 'Geological overview map of Germany at 1:250,000 with rock type, origin, stratigraphy, ice margins an…', DE],
    ['eea-natura2000-habitats', 'Natura 2000 Habitats - Europe', 'European Environment Agency', 'WMS', EUROPE, 'ProtectionAreas', wms('https://bio.discomap.eea.europa.eu/arcgis/services/ProtectedSites/Natura2000Sites/MapServer/WMSServer', '1,2'), 'Sites of Community Importance (SCI) and Special Areas of Conservation (SAC) designated under the Hab…', EU],
    ['europe-road-noise-lden', 'Road Traffic Noise (Lden) - Europe', 'European Environment Agency', 'WMTS', EUROPE, 'Noise', arcgis(`${EEA_NOISE}/NoiseContours_road_lden/ImageServer/exportImage`), 'Day-evening-night road traffic noise contours (Lden 55 dB and above) for major roads and agglomerati…', EU],
    ['europe-road-noise-night', 'Road Traffic Noise (Night) - Europe', 'European Environment Agency', 'WMTS', EUROPE, 'Noise', arcgis(`${EEA_NOISE}/NoiseContours_road_lnight/ImageServer/exportImage`), 'Night-time road traffic noise contours (Lnight 50 dB and above) for major roads and agglomerations a…', EU],
    ['europe-rail-noise-lden', 'Railway Noise (Lden) - Europe', 'European Environment Agency', 'WMTS', EUROPE, 'Noise', arcgis(`${EEA_NOISE}/NoiseContours_rail_lden/ImageServer/exportImage`), 'Day-evening-night railway noise contours (Lden 55 dB and above) for major railways across Europe, reported under the Environmental Noise Directive.', EU],
    ['europe-industrial-noise-lden', 'Industrial Noise (Lden) - Europe', 'European Environment Agency', 'WMTS', EUROPE, 'Noise', arcgis(`${EEA_NOISE}/NoiseContours_ind_lden/ImageServer/exportImage`), 'Day-evening-night industrial noise contours (Lden 55 dB and above) around major industrial sites in…', EU],
    ['europe-aircraft-noise-lden', 'Aircraft Noise (Lden) - Europe', 'European Environment Agency', 'WMTS', EUROPE, 'Noise', arcgis(`${EEA_NOISE}/NoiseContours_air_lden/ImageServer/exportImage`), 'Day-evening-night aircraft noise contours (Lden 55 dB and above) around major airports across Europe', EU],
    ['eu-ied-installations', 'Industrial Emission Sites - Europe', 'EEA', 'WMS', EUROPE, 'Risk', wms('https://air.discomap.eea.europa.eu/arcgis/services/Air/IED_SiteMap/MapServer/WMSServer', '0'), 'Large industrial installations reported under the EU Industrial Emissions Directive, useful for spot…', EU],
    ['eu-floods-directive-2024-risk-zones', 'Flood Risk Zones 2024 - Europe', 'EEA', 'WMTS', EUROPE, 'Risk', arcgis('https://water.discomap.eea.europa.eu/arcgis/rest/services/FloodsDirective/Floods2024_RiskZone_WM/MapServer/export'), 'Flood risk zones reported by EU member states under the Floods Directive (2024 reporting cycle).', EU],
    ['eu-floods-directive-2024-hazard-areas', 'Flood Hazard Areas 2024 - Europe', 'EEA', 'WMTS', EUROPE, 'Risk', arcgis('https://water.discomap.eea.europa.eu/arcgis/rest/services/FloodsDirective/Floods2024_HazardArea_WM/MapServer/export'), 'Areas of potential significant flood risk reported by EU member states under the Floods Directive (2…', EU],
    ['coe-emerald-network-sites', 'Emerald Network Sites - Europe', 'EEA', 'WMS', EUROPE, 'ProtectionAreas', wms('https://bio.discomap.eea.europa.eu/arcgis/services/ProtectedSites/EmeraldSites/MapServer/WMSServer', '3'), 'Areas of special conservation interest under the Bern Convention, covering countries outside the EU…', EU],
    ['eea-nationally-designated-areas', 'National Protected Areas - Europe', 'EEA', 'WMTS', EUROPE, 'ProtectionAreas', arcgis('https://bio.discomap.eea.europa.eu/arcgis/rest/services/ProtectedSites/NatDAv24_Dyna_WM/MapServer/export', '4'), 'Nature reserves, national parks and other protected areas designated under national law in 38 Europe…', EU],
    ['eu-wfd-protected-areas', 'Drinking Water Protection Areas - Europe', 'EEA', 'WMTS', EUROPE, 'ProtectionAreas', arcgis('https://water.discomap.eea.europa.eu/arcgis/rest/services/WISE_WFD/WFD_ProtectedArea_WM/MapServer/export', '8'), 'Drinking water protection areas reported by EU member states under the Water Framework Directive, wi…', EU],
    ['copernicus-imperviousness-density-2018', 'Imperviousness Density 2018 - Europe', 'Copernicus Land Monitoring Service', 'WMS', EUROPE, 'GroundCoverage', wms(`${CLMS}/GioLandPublic/HRL_ImperviousnessDensity_2018/ImageServer/WMSServer`, 'HRL_ImperviousnessDensity_2018'), 'Degree of soil sealing (0-100 %) at 10 m resolution across Europe, from the Copernicus High Resoluti…', EU],
    ['copernicus-tree-cover-density-2018', 'Tree Cover Density 2018 - Europe', 'Copernicus Land Monitoring Service', 'WMS', EUROPE, 'GroundCoverage', wms(`${CLMS}/GioLandPublic/HRL_TreeCoverDensity_2018/ImageServer/WMSServer`, 'HRL_TreeCoverDensity_2018'), 'Tree canopy cover (0-100 %) at 10 m resolution across Europe, from the Copernicus High Resolution La…', EU],
    ['copernicus-built-up-2018', 'Built-up Areas 2018 - Europe', 'Copernicus Land Monitoring Service', 'WMS', EUROPE, 'Building', wms(`${CLMS}/GioLandPublic/HRL_BuiltUp_2018/ImageServer/WMSServer`, 'HRL_BuiltUp_2018'), 'Built-up surfaces (buildings and other man-made structures) at 10 m resolution across Europe, from t…', EU],
    ['copernicus-corine-land-cover-2018', 'CORINE Land Cover 2018 - Europe', 'Copernicus Land Monitoring Service', 'WMS', EUROPE, 'GroundCoverage', wms(`${CLMS}/Corine/CLC2018_WM/MapServer/WMSServer`, '12'), 'Pan-European land cover in 44 classes (artificial, agricultural, forest, wetland and water) at 100 m…', EU],
    ['copernicus-urban-atlas-2018', 'Urban Atlas 2018 - European Cities', 'Copernicus Land Monitoring Service', 'WMS', EUROPE, 'GroundCoverage', wms(`${CLMS}/UrbanAtlas/UA_UrbanAtlas_2018/MapServer/WMSServer`, 'Land_Use_Raster1402'), 'Detailed urban land use (residential density, industrial, green urban areas, etc.) for around 800 fu…', EU],
    ['efas-landslide-susceptibility', 'Landslide Susceptibility - Europe', 'Copernicus EMS', 'WMS', EUROPE, 'Risk', wms(EFAS, 'mapserver:LandSlide'), 'Landslide susceptibility across Europe, as used by the European Flood Awareness System.', EU],
    ['efas-flood-inundation-scenarios', 'River Flood Scenarios - Europe', 'Copernicus EMS', 'WMS', EUROPE, 'Risk', wms(EFAS, 'mapserver:Europe_combined_flood_scenarios'), 'Modelled river flood extents across Europe for a range of return periods. National flood maps are mo…', EU],
    ['nasa-gibs-impervious-surface', 'Impervious Surface - Global', 'NASA GIBS', 'WMS', GLOBAL, 'GroundCoverage', wms(NASA, 'Landsat_Global_Man-made_Impervious_Surface'), 'Global man-made impervious surface derived from Landsat (30 m, 2010). Highlights sealed urban ground…', WORLD],
    ['nasa-gibs-built-up-extent', 'Built-up and Settlement Extent - Global', 'NASA GIBS', 'WMS', GLOBAL, 'Building', wms(NASA, 'Landsat_Human_Built-up_And_Settlement_Extent'), 'Global human built-up and settlement extent derived from Landsat (30 m, 2010).', WORLD],
    ['nasa-gibs-modis-land-cover', 'Land Cover (MODIS IGBP) - Global', 'NASA GIBS', 'WMS', GLOBAL, 'GroundCoverage', wms(NASA, 'MODIS_Combined_L3_IGBP_Land_Cover_Type_Annual'), 'Annual global land cover in 17 IGBP classes from MODIS (500 m). Overview scale only.', WORLD],
    ['nasa-gibs-ndvi-annual', 'Vegetation Index (NDVI) - Global', 'NASA GIBS', 'WMS', GLOBAL, 'GroundCoverage', wms(NASA, 'Landsat_WELD_NDVI_Global_Annual'), 'Annual Landsat NDVI composite (30 m) showing vegetation greenness worldwide.', WORLD],
    ['nasa-gibs-population-density-2020', 'Population Density 2020 - Global', 'NASA GIBS', 'WMS', GLOBAL, 'Demographic', wms(NASA, 'GPW_Population_Density_2020'), 'Gridded Population of the World v4 population density for 2020 (about 1 km). Overview scale only.', WORLD],
    ['global-urban-heat-island', 'Urban Heat Island 2013 - Global', 'NASA SEDAC', 'WMS', GLOBAL, 'Risk', wms(NASA, 'UHI_Urban-Rural_Summer_Day_Max_Land_Surface_Temp_Difference_2013'), 'Summer daytime surface temperature difference between cities and their rural surroundings worldwide,…', WORLD],
    ['global-soilgrids-wrb-soil-groups', 'Soil Groups (WRB) - Global', 'ISRIC', 'WMTS', GLOBAL, 'Geological', wms('https://maps.isric.org/mapserv', 'MostProbable').replace('?request', '?map=/map/wrb.map&request'), 'Most probable World Reference Base soil group worldwide, modelled at 250 m by SoilGrids.', WORLD],
    ['dlr-wsf3d-building-height', 'Building Height (WSF 3D) - Global', 'DLR', 'WMS', GLOBAL, 'Building', wms('https://geoservice.dlr.de/eoc/land/wms', 'WSF3D_V02_BUILDINGHEIGHT'), 'Average building height worldwide at 90 m resolution, with gross building volume, built-up area and…', WORLD],
  ];
}

const KNOWN_ATTRIBUTION: Record<string, string> = {
  GEOSN: '© Staatsbetrieb Geobasisinformation und Vermessung Sachsen (GeoSN)',
  Umweltbundesamt: '© Umweltbundesamt',
};

/** Upstreams behind the PLOTRA WMS proxy (/proxy/mapbox-layer/<layerId>/<path>) – abgeleitet aus dem Proxy-Pfad. */
export const PROXY_UPSTREAMS: Record<string, string> = {
  'germany-protected-areas': 'https://geodienste.bfn.de',
  'germany-radon-bfs': 'https://www.imis.bfs.de',
};

export function layerCatalog(cfg: AppConfig): CatalogLayer[] {
  const base = cfg.publicBaseUrl.replace(/\/$/, '');
  const list: CatalogLayer[] = rows(base).map(([layerId, layerName, source, serviceType, maxBounds, category, serviceUrl, description, [country, iso]]) => ({
    serviceUrl,
    layerId,
    layerName,
    layerType: 'WMS',
    layerDataSource: source,
    maxBounds,
    isLive: false,
    serviceType,
    metadata: {
      description,
      country,
      category,
      attribution: KNOWN_ATTRIBUTION[source] ?? `© ${source}`,
      license: 'PROVIDER_TERMS',
      isoCountryCode: iso,
      webpageUrl: serviceUrl.includes('/proxy/') ? PROXY_UPSTREAMS[layerId]! : new URL(serviceUrl.replace('{bbox-epsg-3857}', '0')).origin,
    },
  }));
  // Einziger Live-Layer: Mapbox-Satellit (Token aus der Umgebung).
  // geht an den Browser → nur das öffentliche Token
  if (cfg.mapboxPublicToken) {
    list.splice(list.length - 2, 0, {
      // Instead of the v4 raster tiles (`mapbox.satellite/{z}/{x}/{y}@2x.jpg90`, HTTP 429 with the configured token)
      // the same imagery comes from the Static Tiles API (style satellite-v9, 512-px tiles).
      serviceUrl: `https://api.mapbox.com/styles/v1/mapbox/satellite-v9/tiles/512/{z}/{x}/{y}?access_token=${cfg.mapboxPublicToken}`,
      layerId: 'mapbox-satellite',
      layerName: 'Satellite Imagery',
      layerType: 'WMS',
      layerDataSource: 'Mapbox',
      maxBounds: GLOBAL,
      isLive: true,
      serviceType: 'WMTS',
      metadata: {
        description: 'Global satellite and aerial imagery composited by Mapbox from Maxar and other providers, continuousl…',
        country: 'Global',
        category: 'Topographic',
        attribution: '© Mapbox © Maxar',
        license: 'PROVIDER_TERMS',
        isoCountryCode: 'GLOBAL',
        webpageUrl: 'https://www.mapbox.com',
      },
    });
  }
  return list;
}

export function layersAt(cfg: AppConfig, lon?: number, lat?: number): CatalogLayer[] {
  const all = layerCatalog(cfg);
  if (lon === undefined || lat === undefined || !Number.isFinite(lon) || !Number.isFinite(lat)) return all;
  return all.filter((l) => lon >= l.maxBounds[0] && lon <= l.maxBounds[2] && lat >= l.maxBounds[1] && lat <= l.maxBounds[3]);
}

/** Fill a catalogue service URL with a 3857 bbox and pixel size (WMS width/height or ArcGIS size=w,h). */
export function fillServiceUrl(serviceUrl: string, bbox: number[], width: number, height: number): string {
  return serviceUrl
    .replace('{bbox-epsg-3857}', bbox.join(','))
    .replace(/([?&])width=\d+/i, `$1width=${width}`)
    .replace(/([?&])height=\d+/i, `$1height=${height}`)
    .replace(/([?&])size=\d+,\d+/i, `$1size=${width},${height}`);
}

/** Resolve PLOTRA-proxy URLs to their upstream for server-side fetches. */
export function resolveUpstream(url: string, cfg: AppConfig): string {
  const base = cfg.publicBaseUrl.replace(/\/$/, '');
  const m = url.startsWith(`${base}/proxy/mapbox-layer/`) ? url.slice(`${base}/proxy/mapbox-layer/`.length) : null;
  if (!m) return url;
  const slash = m.indexOf('/');
  const id = m.slice(0, slash);
  const up = PROXY_UPSTREAMS[id];
  return up ? `${up}/${m.slice(slash + 1)}` : url;
}
