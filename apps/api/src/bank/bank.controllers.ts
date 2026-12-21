import type { IncomingMessage } from 'node:http';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UnsupportedMediaTypeException,
  UseGuards,
} from '@nestjs/common';
import {
  BANK_CSV_CONTENT_TYPE,
  BANK_PREVIEW_PROFILE_HEADER,
  BANK_STATEMENT_ACCOUNT_HEADER,
  BANK_STATEMENT_CLOSING_HEADER,
  BANK_STATEMENT_FILE_NAME_HEADER,
  BANK_STATEMENT_MAX_BYTES,
  BANK_STATEMENT_OPENING_HEADER,
  BANK_XLSX_CONTENT_TYPE,
  type BankFileFormat,
  type BankImportProfileConfig,
  bankImportProfileConfigSchema,
  bankImportProfilePutSchema,
  type BankImportProfileResponse,
  type BankImportProfilesResponse,
  type BankStatementFormat,
  type BankStatementPreviewResponse,
  type BankAccountCreate,
  bankAccountCreateSchema,
  type BankAccountListQuery,
  bankAccountListQuerySchema,
  type BankAccountResponse,
  type BankAccountUpdate,
  bankAccountUpdateSchema,
  type BankCoverageResponse,
  type BankStatementImportResponse,
  type BankStatementListQuery,
  bankStatementListQuerySchema,
  type BankStatementUploadResponse,
  type BankTransactionListQuery,
  type BankTransactionListResponse,
  bankTransactionListQuerySchema,
  type BankTransactionResponse,
  type InternalTransferBatch,
  type InternalTransferBatchResponse,
  internalTransferBatchSchema,
  type InternalTransferCancel,
  internalTransferCancelSchema,
  type InternalTransferCreate,
  internalTransferCreateSchema,
  type InternalTransferDiscard,
  internalTransferDiscardSchema,
  type InternalTransferListQuery,
  internalTransferListQuerySchema,
  type InternalTransferProposalListResponse,
  type InternalTransferProposalQuery,
  internalTransferProposalQuerySchema,
  type InternalTransferResponse,
  type ListResponse,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { DomainError } from '../common/domain-error.js';
import { BankAccountsService } from './bank-accounts.service.js';
import { previewBankFile } from './bank-file-reading.js';
import { BankImportProfilesService } from './bank-import-profiles.service.js';
import { BankStatementsService, cleanStatementFileName } from './bank-statements.service.js';
import { BankTransactionsService } from './bank-transactions.service.js';
import { InternalTransfersService } from './internal-transfers.service.js';

/** Conti bancari dell'azienda, riservati al proprietario. Mai cancellati: si disattivano. */
@Controller('bank-accounts')
@UseGuards(OwnerSessionGuard)
export class BankAccountsController {
  constructor(@Inject(BankAccountsService) private readonly accounts: BankAccountsService) {}

  @Get()
  list(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: bankAccountListQuerySchema }) query: BankAccountListQuery,
  ): Promise<ListResponse<BankAccountResponse>> {
    return this.accounts.list(owner, query);
  }

  @Post()
  create(@CurrentOwner() owner: OwnerContext, @Body({ schema: bankAccountCreateSchema }) body: BankAccountCreate): Promise<BankAccountResponse> {
    return this.accounts.create(owner, body);
  }

  /** Prima di `:id`, altrimenti «coverage» sarebbe letto come un identificativo. */
  @Get('coverage')
  coverage(@CurrentOwner() owner: OwnerContext): Promise<BankCoverageResponse> {
    return this.accounts.coverage(owner);
  }

  @Get(':id')
  get(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<BankAccountResponse> {
    return this.accounts.get(owner, id);
  }

  @Patch(':id')
  update(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: bankAccountUpdateSchema }) body: BankAccountUpdate,
  ): Promise<BankAccountResponse> {
    return this.accounts.update(owner, id, body);
  }
}

/** 400 con il campo esatto (`config.columns.amount.debit.letter`, `expectedVersion`…): l'interfaccia lo mostra accanto al campo. */
function requestInvalid(issues: ReadonlyArray<{ message: string; path: ReadonlyArray<PropertyKey> }>, prefix: string[] = []): BadRequestException {
  const [first] = issues;
  const field = [...prefix, ...(first?.path ?? []).filter((segment) => typeof segment === 'string' || typeof segment === 'number').map(String)].join('.');
  return new BadRequestException({
    statusCode: 400,
    code: 'REQUEST_INVALID',
    message: first?.message ?? 'Richiesta non valida.',
    ...(field ? { field } : {}),
    issues: issues.map((issue) => issue.message),
  });
}

const formatParam = (value: string): BankFileFormat => {
  if (value === 'csv' || value === 'xlsx') return value;
  throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'Formato non previsto: csv o xlsx.' });
};

/**
 * Profili di lettura degli estratti CSV ed Excel di un conto (puntata 56): ultima versione e storia per formato; una
 * versione nuova con il compare-and-set sull'ultima vista. Il corpo si valida qui per dire nel 400 il campo esatto.
 */
@Controller('bank-accounts/:id/import-profiles')
@UseGuards(OwnerSessionGuard)
export class BankImportProfilesController {
  constructor(@Inject(BankImportProfilesService) private readonly profiles: BankImportProfilesService) {}

  @Get()
  list(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<BankImportProfilesResponse> {
    return this.profiles.list(owner, id);
  }

  @Put(':format')
  save(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Param('format') format: string,
    @Body() body: unknown,
  ): Promise<BankImportProfileResponse> {
    const parsed = bankImportProfilePutSchema.safeParse(body);
    if (!parsed.success) throw requestInvalid(parsed.error.issues);
    return this.profiles.save(owner, id, formatParam(format), parsed.data);
  }
}

const tooLarge = (bytes: number, reason: 'CAMT_TOO_LARGE' | 'FILE_TOO_LARGE') =>
  new DomainError('BANK_STATEMENT_INVALID', `Il file supera il tetto di ${BANK_STATEMENT_MAX_BYTES / (1024 * 1024)} MB.`, undefined, undefined, undefined, {
    reason,
    details: { bytes, max: BANK_STATEMENT_MAX_BYTES },
  });

/**
 * Corpo della richiesta come byte, con il tetto controllato prima di leggere (lunghezza dichiarata) e durante (byte
 * arrivati): oltre il tetto la lettura si ferma e non si tiene nulla in memoria oltre `BANK_STATEMENT_MAX_BYTES`.
 */
export function readRequestBytes(
  request: IncomingMessage,
  max = BANK_STATEMENT_MAX_BYTES,
  reason: 'CAMT_TOO_LARGE' | 'FILE_TOO_LARGE' = 'CAMT_TOO_LARGE',
): Promise<Uint8Array> {
  const declared = Number(request.headers['content-length']);
  if (Number.isFinite(declared) && declared > max) return Promise.reject(tooLarge(declared, reason));
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    const finish = (error: unknown, value?: Uint8Array) => {
      if (done) return;
      done = true;
      request.off('data', onData);
      if (error) reject(error);
      else resolve(value ?? new Uint8Array(0));
    };
    const onData = (chunk: Buffer) => {
      size += chunk.length;
      if (size > max) {
        chunks.length = 0;
        request.pause();
        finish(tooLarge(size, reason));
        return;
      }
      chunks.push(chunk);
    };
    request.on('data', onData);
    request.once('end', () => finish(null, new Uint8Array(Buffer.concat(chunks))));
    request.once('error', (error) => finish(error));
  });
}

const CAMT_TYPES = ['application/xml', 'text/xml', 'application/octet-stream'];

/** Formato dal tipo del corpo: XML ⇒ CAMT.053, `text/csv` ⇒ CSV, `.xlsx` ⇒ Excel; altro (anche `.xlsm` con le macro) ⇒ null. */
export function statementFormatOf(contentType: string | undefined): BankStatementFormat | null {
  const type = (contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (CAMT_TYPES.includes(type)) return 'camt053';
  if (type === BANK_CSV_CONTENT_TYPE) return 'csv';
  if (type === BANK_XLSX_CONTENT_TYPE) return 'xlsx';
  return null;
}

const headerValue = (request: IncomingMessage, name: string): string | undefined => {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
};

/** Profilo non salvato dell'anteprima (`encodeURIComponent` del JSON); assente ⇒ null; rotto o non valido ⇒ 400 col campo. */
export function parsePreviewProfile(header: string | undefined, format: BankFileFormat): BankImportProfileConfig | null {
  if (header === undefined || header.trim() === '') return null;
  let value: unknown;
  try {
    value = JSON.parse(decodeURIComponent(header));
  } catch {
    throw requestInvalid([{ message: 'Il profilo dell\'anteprima non è leggibile.', path: [] }], ['profile']);
  }
  const parsed = bankImportProfileConfigSchema.safeParse(value);
  if (!parsed.success) throw requestInvalid(parsed.error.issues, ['profile']);
  if (parsed.data.format !== format) {
    throw requestInvalid([{ message: `Il profilo è per il formato ${parsed.data.format}, il file è ${format}.`, path: ['format'] }], ['profile']);
  }
  return parsed.data;
}

/**
 * Estratti conto. Il file arriva come corpo con il suo tipo (i byte tali e quali): `application/xml` per il CAMT.053,
 * `text/csv` per il CSV, il tipo di `.xlsx` per Excel; il nome nell'intestazione `x-file-name`, per CSV ed Excel il
 * conto e i saldi facoltativi nelle intestazioni `x-bank-*`. Nessun parser del corpo in mezzo: lo legge il controller,
 * con il tetto. Un altro tipo (anche `.xlsm`, con le macro) ⇒ 415.
 */
@Controller('bank-statements')
@UseGuards(OwnerSessionGuard)
export class BankStatementsController {
  constructor(@Inject(BankStatementsService) private readonly statements: BankStatementsService) {}

  @Post()
  @HttpCode(201)
  async upload(@CurrentOwner() owner: OwnerContext, @Req() request: IncomingMessage): Promise<BankStatementUploadResponse> {
    const format = statementFormatOf(request.headers['content-type']);
    if (!format) {
      throw new UnsupportedMediaTypeException('Il file si carica come application/xml (CAMT.053), text/csv o .xlsx.');
    }
    const fileName = cleanStatementFileName(headerValue(request, BANK_STATEMENT_FILE_NAME_HEADER), format);
    if (format === 'camt053') {
      const bytes = await readRequestBytes(request);
      return this.statements.upload(owner, bytes, fileName, headerValue(request, BANK_STATEMENT_ACCOUNT_HEADER));
    }
    const bytes = await readRequestBytes(request, BANK_STATEMENT_MAX_BYTES, 'FILE_TOO_LARGE');
    return this.statements.uploadFile(owner, format, bytes, fileName, {
      accountId: headerValue(request, BANK_STATEMENT_ACCOUNT_HEADER),
      openingBalance: headerValue(request, BANK_STATEMENT_OPENING_HEADER),
      closingBalance: headerValue(request, BANK_STATEMENT_CLOSING_HEADER),
    });
  }

  /** Anteprima di un file CSV o Excel con un profilo facoltativo non salvato: prime righe e movimenti letti. Nulla si salva. */
  @Post('preview')
  @HttpCode(200)
  async preview(@Req() request: IncomingMessage): Promise<BankStatementPreviewResponse> {
    const format = statementFormatOf(request.headers['content-type']);
    if (format !== 'csv' && format !== 'xlsx') {
      throw new UnsupportedMediaTypeException('L\'anteprima è per i file text/csv e .xlsx.');
    }
    const profile = parsePreviewProfile(headerValue(request, BANK_PREVIEW_PROFILE_HEADER), format);
    const bytes = await readRequestBytes(request, BANK_STATEMENT_MAX_BYTES, 'FILE_TOO_LARGE');
    return previewBankFile(format, bytes, profile);
  }

  @Get()
  list(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: bankStatementListQuerySchema }) query: BankStatementListQuery,
  ): Promise<ListResponse<BankStatementImportResponse>> {
    return this.statements.list(owner, query);
  }

  @Get(':id')
  get(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<BankStatementImportResponse> {
    return this.statements.get(owner, id);
  }
}

/** Movimenti bancari, in sola lettura. */
@Controller('bank-transactions')
@UseGuards(OwnerSessionGuard)
export class BankTransactionsController {
  constructor(@Inject(BankTransactionsService) private readonly transactions: BankTransactionsService) {}

  @Get()
  list(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: bankTransactionListQuerySchema }) query: BankTransactionListQuery,
  ): Promise<BankTransactionListResponse> {
    return this.transactions.list(owner, query);
  }

  @Get(':id')
  get(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<BankTransactionResponse> {
    return this.transactions.get(owner, id);
  }
}

/**
 * Giroconti tra conti dell'azienda (puntata 56): proposte calcolate dal codice, conferma, scarto e annullamento solo del
 * proprietario. Nessuna conferma automatica.
 */
@Controller('internal-transfers')
@UseGuards(OwnerSessionGuard)
export class InternalTransfersController {
  constructor(@Inject(InternalTransfersService) private readonly transfers: InternalTransfersService) {}

  @Get('proposals')
  proposals(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: internalTransferProposalQuerySchema }) query: InternalTransferProposalQuery,
  ): Promise<InternalTransferProposalListResponse> {
    return this.transfers.proposals(owner, query);
  }

  @Get()
  list(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: internalTransferListQuerySchema }) query: InternalTransferListQuery,
  ): Promise<ListResponse<InternalTransferResponse>> {
    return this.transfers.list(owner, query);
  }

  @Post()
  create(@CurrentOwner() owner: OwnerContext, @Body({ schema: internalTransferCreateSchema }) body: InternalTransferCreate): Promise<InternalTransferResponse> {
    return this.transfers.create(owner, body);
  }

  /** In blocco (al più 50 coppie): esito per coppia, 200 anche se qualcuna non riesce. */
  @Post('batch')
  @HttpCode(200)
  confirmBatch(@CurrentOwner() owner: OwnerContext, @Body() body: unknown): Promise<InternalTransferBatchResponse> {
    return this.transfers.confirmBatch(owner, parseTransferBatch(body));
  }

  @Post('discard')
  discard(@CurrentOwner() owner: OwnerContext, @Body({ schema: internalTransferDiscardSchema }) body: InternalTransferDiscard): Promise<InternalTransferResponse> {
    return this.transfers.discard(owner, body);
  }

  @Get(':id')
  get(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<InternalTransferResponse> {
    return this.transfers.get(owner, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: internalTransferCancelSchema }) body: InternalTransferCancel,
  ): Promise<InternalTransferResponse> {
    return this.transfers.cancel(owner, id, body);
  }
}

/** Corpo in blocco: 400 `REQUEST_INVALID` con `field` del primo problema (per esempio `pairs`). */
function parseTransferBatch(body: unknown): InternalTransferBatch {
  const result = internalTransferBatchSchema.safeParse(body);
  if (result.success) return result.data;
  const first = result.error.issues[0];
  const field = first ? first.path.map(String).join('.') : '';
  throw new BadRequestException({
    statusCode: 400,
    code: 'REQUEST_INVALID',
    message: first?.message ?? 'Richiesta non valida.',
    ...(field ? { field } : {}),
    issues: result.error.issues.map((issue) => issue.message),
  });
}
