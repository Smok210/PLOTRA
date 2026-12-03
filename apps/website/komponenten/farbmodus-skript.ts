/*
 * Farbmodus wie in der App: hell, dunkel oder wie das System, gespeichert unter „plotra-theme“, gesetzt als data-theme am
 * <html>. Dieses Skript läuft im <head> vor dem ersten Bild, damit beim Laden nichts hell aufblitzt.
 */
export const FARBMODUS_SKRIPT =
  "try{var c=localStorage.getItem('plotra-theme'),d=c==='dark'||(c==='system'&&matchMedia('(prefers-color-scheme: dark)').matches),e=document.documentElement;e.dataset.theme=d?'dark':'light';e.style.colorScheme=d?'dark':'light'}catch(x){}";
