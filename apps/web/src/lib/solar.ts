// Sonnenstand nach NOAA (Spencer/Meeus-Näherung), Genauigkeit < 0.5° – ausreichend für Schatten/Sonnenstunden.
// Seit Dok. 49 (UMW-B5) gemeinsam mit dem Server im Engine-Modul @plotra/engine/sun.

export { sunPosition, localTimeToUTC, sunDirectionENU, dayOfYear, type SunPosition } from '@plotra/engine/sun';
