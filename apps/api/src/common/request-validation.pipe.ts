import {
  type ArgumentMetadata,
  BadRequestException,
  StandardSchemaValidationPipe,
  type StandardSchemaValidationPipeOptions,
} from '@nestjs/common';

/** Problema di validazione di uno schema (Standard Schema), senza dipendere dal pacchetto delle specifiche. */
type Issue = Parameters<NonNullable<StandardSchemaValidationPipeOptions['exceptionFactory']>>[0][number];

/** Nome del primo parametro coinvolto (per esempio `limit`), se il problema ne indica uno. */
function firstField(issues: readonly Issue[]): string | undefined {
  const segment = issues[0]?.path?.[0];
  const key = typeof segment === 'object' && segment !== null ? segment.key : segment;
  return typeof key === 'string' ? key : undefined;
}

/** 400 di validazione del corpo: messaggio generico e l'elenco dei problemi (i moduli dell'interfaccia lo mostrano in cima). */
export const bodyInvalid = (issues: readonly Issue[]) =>
  new BadRequestException({
    statusCode: 400,
    code: 'REQUEST_INVALID',
    message: 'Richiesta non valida.',
    issues: issues.map((issue) => issue.message),
  });

/**
 * 400 di validazione dei parametri dell'indirizzo (elenchi, filtri): come nel riepilogo per mese e nel cruscotto,
 * con il parametro che non va (`field`, per esempio `limit` oltre il tetto) e il suo messaggio.
 */
export function queryInvalid(issues: readonly Issue[]): BadRequestException {
  const field = firstField(issues);
  return new BadRequestException({
    statusCode: 400,
    code: 'REQUEST_INVALID',
    message: issues[0]?.message ?? 'Richiesta non valida.',
    ...(field ? { field } : {}),
    issues: issues.map((issue) => issue.message),
  });
}

/**
 * Validazione delle richieste con gli schemi Zod dei contratti. Il corpo risponde come sempre (`bodyInvalid`); i
 * parametri dell'indirizzo indicano anche il campo (`queryInvalid`).
 */
export class RequestValidationPipe extends StandardSchemaValidationPipe {
  constructor() {
    super({ exceptionFactory: bodyInvalid });
  }

  override async transform<T = unknown>(value: T, metadata: ArgumentMetadata): Promise<T> {
    const schema = metadata.schema;
    if (metadata.type !== 'query' || !schema) return super.transform(value, metadata);
    this.stripProtoKeys(value);
    const result = await this.validate<T>(value, schema, this.validateOptions);
    if (result.issues) throw queryInvalid(result.issues);
    return result.value;
  }
}
