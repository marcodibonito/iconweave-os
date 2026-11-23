import type { IncomingMessage } from 'node:http';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UnsupportedMediaTypeException,
  UseGuards,
} from '@nestjs/common';
import {
  BANK_STATEMENT_FILE_NAME_HEADER,
  BANK_STATEMENT_MAX_BYTES,
  type BankAccountCreate,
  bankAccountCreateSchema,
  type BankAccountListQuery,
  bankAccountListQuerySchema,
  type BankAccountResponse,
  type BankAccountUpdate,
  bankAccountUpdateSchema,
  type BankStatementImportResponse,
  type BankStatementListQuery,
  bankStatementListQuerySchema,
  type BankStatementUploadResponse,
  type BankTransactionListQuery,
  type BankTransactionListResponse,
  bankTransactionListQuerySchema,
  type BankTransactionResponse,
  type ListResponse,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { DomainError } from '../common/domain-error.js';
import { BankAccountsService } from './bank-accounts.service.js';
import { BankStatementsService, cleanStatementFileName } from './bank-statements.service.js';
import { BankTransactionsService } from './bank-transactions.service.js';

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

const tooLarge = (bytes: number) =>
  new DomainError('BANK_STATEMENT_INVALID', `Il file supera il tetto di ${BANK_STATEMENT_MAX_BYTES / (1024 * 1024)} MB.`, undefined, undefined, undefined, {
    reason: 'CAMT_TOO_LARGE',
    details: { bytes, max: BANK_STATEMENT_MAX_BYTES },
  });

/**
 * Corpo della richiesta come byte, con il tetto controllato prima di leggere (lunghezza dichiarata) e durante (byte
 * arrivati): oltre il tetto la lettura si ferma e non si tiene nulla in memoria oltre `BANK_STATEMENT_MAX_BYTES`.
 */
export function readRequestBytes(request: IncomingMessage, max = BANK_STATEMENT_MAX_BYTES): Promise<Uint8Array> {
  const declared = Number(request.headers['content-length']);
  if (Number.isFinite(declared) && declared > max) return Promise.reject(tooLarge(declared));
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
        finish(tooLarge(size));
        return;
      }
      chunks.push(chunk);
    };
    request.on('data', onData);
    request.once('end', () => finish(null, new Uint8Array(Buffer.concat(chunks))));
    request.once('error', (error) => finish(error));
  });
}

const ACCEPTED_TYPES = ['application/xml', 'text/xml', 'application/octet-stream'];

/**
 * Estratti conto CAMT.053. Il file arriva come corpo `application/xml` (i byte tali e quali), il nome nell'intestazione
 * `x-file-name`. Nessun parser del corpo in mezzo: lo legge il controller, con il tetto.
 */
@Controller('bank-statements')
@UseGuards(OwnerSessionGuard)
export class BankStatementsController {
  constructor(@Inject(BankStatementsService) private readonly statements: BankStatementsService) {}

  @Post()
  @HttpCode(201)
  async upload(@CurrentOwner() owner: OwnerContext, @Req() request: IncomingMessage): Promise<BankStatementUploadResponse> {
    const type = (request.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
    if (!ACCEPTED_TYPES.includes(type)) {
      throw new UnsupportedMediaTypeException('Il file si carica come application/xml.');
    }
    const header = request.headers[BANK_STATEMENT_FILE_NAME_HEADER];
    const fileName = cleanStatementFileName(Array.isArray(header) ? header[0] : header);
    const bytes = await readRequestBytes(request);
    return this.statements.upload(owner, bytes, fileName);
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
