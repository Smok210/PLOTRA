// Entwürfe von Bebauungsplänen im Web suchen (Dok. 75 §20): Auffangweg für Städte, die Unterlagen laufender oder
// abgeschlossener Beteiligungen offen ablegen, aber ohne Verzeichnis (Dresden: dresden.de/media/pdf/stadtplanung/offenlagen/).
// Claude sucht mit der Websuche nur auf den genannten Rechnern. Zurück kommen ausschließlich Adressen, die in den
// Suchergebnissen oder in der Antwort stehen; ob eine Adresse zum Plan gehört, prüft der Aufrufer am Dateinamen.
import Anthropic from '@anthropic-ai/sdk';

export interface DraftQuery {
  /** Nummer des Verfahrens, z. B. „3052“ */
  number: string;
  /** Bezeichnung, z. B. „Dresden-Altstadt II Nr. 33 – Nicolaistraße“ */
  name: string;
  /** „Bebauungsplan“ oder „vorhabenbezogener Bebauungsplan“ */
  kind: string;
  /** Rechner, auf denen gesucht wird */
  domains: string[];
  /** Ordner, in dem die Stadt die Unterlagen ablegt (Hinweis für die Suche) */
  folder: string;
}
export interface DraftHit {
  url: string;
  title: string;
}
export type DraftSearch = (q: DraftQuery, signal?: AbortSignal) => Promise<DraftHit[]>;

const SYSTEM =
  'Du suchst amtliche Planunterlagen einer deutschen Stadt. Nutze die Websuche. Gesucht sind die PDF-Dateien des Entwurfs eines Bebauungsplans: der Rechtsplan (auch Planzeichnung oder Planteil genannt) und die textlichen Festsetzungen. Begründung, Gutachten, Stellungnahmen und Amtsblatt sind nicht gesucht – findest du nur solche, suche gezielt weiter: je eine Suche mit der Plannummer und „Planzeichnung“, „Rechtsplan“ und „Textliche Festsetzungen“. Schreibe am Ende jede gefundene PDF-Adresse des Rechtsplans und der Festsetzungen vollständig in eine eigene Zeile, ohne weiteren Text. Findest du nichts, schreibe „nichts gefunden“. Erfinde keine Adressen und leite keine aus anderen Dateinamen ab.';

/** Websuche über die Claude API; höchstens fünf Suchanfragen je Plan */
export function claudeDraftSearch(opts: { apiKey: string; model: string; client?: Anthropic }): DraftSearch {
  const client = opts.client ?? new Anthropic({ apiKey: opts.apiKey });
  // Rückfall bei einer Ablehnung durch die Schutzfilter – wie beim Lesen der Pläne (bplanRead.ts)
  const fallback = /^claude-(opus|sonnet|fable)-/.test(opts.model);
  return async (q, signal) => {
    const ask = `Suche die Entwurfsunterlagen zum ${q.kind} Nr. ${q.number} „${q.name}“. Die Stadt legt solche Dateien unter ${q.folder} ab; die Dateinamen enthalten die Nummer (zum Beispiel „B-${q.number}“ oder „Bp${q.number}“).`;
    const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: 'user', content: ask }];
    const hits = new Map<string, string>();
    // eine angehaltene Suche (pause_turn) wird höchstens zweimal fortgesetzt
    for (let round = 0; round < 3; round++) {
      const msg = await client.beta.messages.create(
        {
          model: opts.model,
          max_tokens: 4000,
          system: SYSTEM,
          messages,
          tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: 5, allowed_domains: q.domains }],
          output_config: { effort: 'low' },
          ...(fallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
        },
        { signal },
      );
      for (const block of msg.content) {
        if (block.type === 'web_search_tool_result' && Array.isArray(block.content)) {
          for (const r of block.content) if (r.type === 'web_search_result' && !hits.has(r.url)) hits.set(r.url, r.title ?? '');
        } else if (block.type === 'text') {
          for (const m of block.text.matchAll(/https?:\/\/[^\s<>"')\]]+/g)) if (!hits.has(m[0])) hits.set(m[0], '');
        }
      }
      const u = msg.usage;
      console.log(`[bplan-search] ${msg.model} plan=${q.number} in=${u.input_tokens} out=${u.output_tokens} suchen=${u.server_tool_use?.web_search_requests ?? 0} stop=${msg.stop_reason}`);
      if (msg.stop_reason !== 'pause_turn') break;
      messages.push({ role: 'assistant', content: msg.content as Anthropic.Beta.BetaContentBlockParam[] });
    }
    return [...hits].map(([url, title]) => ({ url, title }));
  };
}
