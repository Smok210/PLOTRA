// Raumprogramm vorhanden? (Dok. 121 §9: „Programm“ steht in der Schrittleiste nur mit geladenem Raumprogramm). Workspace setzt den
// Wert aus der Objektliste; stepLayout liest ihn, damit die Leiste ohne Programm genau wie bisher bleibt.
export const programPresence = $state({ on: false });
