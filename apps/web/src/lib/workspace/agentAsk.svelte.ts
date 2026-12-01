// Den Assistenten aus der App heraus fragen (Dok. 88 §14): aus der Auswahl („Assistent fragen“) und aus Warnungen („Beheben
// lassen“). Der Arbeitsbereich öffnet das Chatfenster, der Chat übernimmt die Anfrage: mit `send` wird sie gleich gesendet,
// sonst steht sie zum Weiterschreiben im Eingabefeld.
export interface AgentAskRequest {
  id: number;
  prompt: string;
  send: boolean;
  /** Objekt, auf das sich die Frage bezieht (geht als Auswahl mit, auch wenn sie inzwischen aufgehoben ist) */
  focus?: { id: string; type?: string; name: string };
}

class AgentAsk {
  request = $state.raw<AgentAskRequest | null>(null);
  private seq = 0;

  ask(prompt: string, opts: { send?: boolean; focus?: AgentAskRequest['focus'] } = {}) {
    this.request = { id: ++this.seq, prompt, send: !!opts.send, ...(opts.focus ? { focus: opts.focus } : {}) };
  }

  take(): AgentAskRequest | null {
    const r = this.request;
    this.request = null;
    return r;
  }
}

export const agentAsk = new AgentAsk();
