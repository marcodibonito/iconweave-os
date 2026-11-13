// Saluto dell'intestazione: logica pura, provata in greeting.test.ts.

export type Greeting = 'Buongiorno' | 'Buon pomeriggio' | 'Buonasera';

/** Saluto per l'ora (0–23): Buongiorno dalle 5 alle 13, Buon pomeriggio fino alle 18, poi Buonasera. */
export function greetingFor(hour: number): Greeting {
  if (hour >= 5 && hour < 13) return 'Buongiorno';
  if (hour >= 13 && hour < 18) return 'Buon pomeriggio';
  return 'Buonasera';
}

/** Il nome di battesimo da mostrare nel saluto: la prima parola del nome completo. */
export function firstName(fullName: string): string {
  const [first] = fullName.trim().split(/\s+/);
  return first ?? '';
}
