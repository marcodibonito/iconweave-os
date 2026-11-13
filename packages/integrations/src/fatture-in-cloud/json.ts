// Lettura del JSON di Fatture in Cloud senza perdere precisione: ogni numero diventa un `ExactNumber` con il suo testo
// originale (terzo argomento del reviver di `JSON.parse`, disponibile da Node.js 21 e quindi in 22). Gli importi si
// convertono poi in centesimi da quel testo (`exactAmount`), mai da un `number` JavaScript.

export class ExactNumber {
  constructor(readonly source: string) {}
}

type Reviver = (this: unknown, key: string, value: unknown, context?: { source?: string }) => unknown;
const parse = JSON.parse as (text: string, reviver: Reviver) => unknown;

export class ExactJsonError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExactJsonError';
  }
}

/** Come `JSON.parse`, ma i numeri restano testo esatto (`ExactNumber`). Errore se il JSON non è valido. */
export function parseExactJson(text: string): unknown {
  try {
    return parse(text, (_key, value, context) => {
      if (typeof value !== 'number') return value;
      if (typeof context?.source !== 'string') {
        throw new ExactJsonError('Il motore JavaScript non fornisce il testo dei numeri: lettura esatta impossibile.');
      }
      return new ExactNumber(context.source);
    });
  } catch (error) {
    if (error instanceof ExactJsonError) throw error;
    throw new ExactJsonError('Risposta non in formato JSON.');
  }
}
