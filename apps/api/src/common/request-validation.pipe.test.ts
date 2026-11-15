import { BadRequestException } from '@nestjs/common';
import { clientCreateSchema, clientListQuerySchema, MAX_LIMIT } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { RequestValidationPipe } from './request-validation.pipe.js';

const pipe = new RequestValidationPipe();

async function rejection(run: () => Promise<unknown>): Promise<Record<string, unknown>> {
  try {
    await run();
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    return (error as BadRequestException).getResponse() as Record<string, unknown>;
  }
  throw new Error('nessun errore');
}

describe('validazione delle richieste', () => {
  it('parametri dell’indirizzo: valori validi trasformati, limit fino al tetto', async () => {
    const metadata = { type: 'query' as const, schema: clientListQuerySchema };
    await expect(pipe.transform({ limit: String(MAX_LIMIT) }, metadata)).resolves.toMatchObject({ limit: MAX_LIMIT, offset: 0 });
  });

  it('parametri dell’indirizzo oltre il tetto ⇒ 400 con field e il messaggio del parametro', async () => {
    const body = await rejection(() => pipe.transform({ limit: String(MAX_LIMIT + 1) }, { type: 'query', schema: clientListQuerySchema }));
    expect(body).toMatchObject({ statusCode: 400, code: 'REQUEST_INVALID', field: 'limit', message: `limit: al massimo ${MAX_LIMIT}` });
    expect(body.issues).toEqual([`limit: al massimo ${MAX_LIMIT}`]);
  });

  it('corpo non valido: risposta di sempre, senza field', async () => {
    const body = await rejection(() => pipe.transform({ kind: 'company', name: '' }, { type: 'body', schema: clientCreateSchema }));
    expect(body).toMatchObject({ statusCode: 400, code: 'REQUEST_INVALID', message: 'Richiesta non valida.' });
    expect(body).not.toHaveProperty('field');
  });
});
