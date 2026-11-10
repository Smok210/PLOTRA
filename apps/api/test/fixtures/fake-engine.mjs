// Test-Engine für den Rechenpool: blockiert die CPU für ms Millisekunden
export function generateOnParcel({ ms = 200, tag = '' } = {}) {
  const end = Date.now() + ms;
  while (Date.now() < end) { /* rechnen */ }
  return { tag, success: true };
}
export function regenerateBuilding() {
  throw new Error('absichtlicher Fehler');
}
export function scenarioSetbackCheck() {
  while (true) { /* hängt */ }
}
