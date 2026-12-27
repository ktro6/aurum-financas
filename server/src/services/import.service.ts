import crypto from 'node:crypto';
import { desc, eq, inArray } from 'drizzle-orm';
import {
  parseBRLToCents,
  parseFlexibleDateToISO,
} from '@shared/formatters.js';
import type { AppDatabase } from '../db/index.js';
import {
  accounts,
  categories,
  creditCards,
  importBatches,
  obligationPayments,
  transactions,
} from '../db/schema.js';
import { calculateBillingMonth } from './card.service.js';

export interface ParsedImportRow {
  rowIndex: number;
  date: string;
  description: string;
  amountCents: number;
  type: 'income' | 'expense';
  importHash: string;
  isDuplicate: boolean;
  fitId?: string | null;
}

export interface CsvColumnMapping {
  dateColumn: string;
  descriptionColumn: string;
  amountColumn: string;
  typeColumn?: string;
  invertSign?: boolean;
}

export function normalizeText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildImportHash(params: {
  targetId: string;
  date: string;
  amountCents: number;
  type: 'income' | 'expense';
  description: string;
  fitId?: string | null;
}): string {
  const key = params.fitId
    ? `ofx|${params.targetId}|${params.fitId}|${params.amountCents}`
    : `row|${params.targetId}|${params.date}|${params.amountCents}|${params.type}|${normalizeText(params.description)}`;
  return crypto.createHash('sha256').update(key).digest('hex');
}

export const MAX_IMPORT_ROWS = 2000;
export const MAX_IMPORT_DESCRIPTION_LENGTH = 200;
const MAX_CSV_COLUMNS = 64;
const MAX_CSV_CELL_LENGTH = 8192;
const MAX_CSV_DETECT_SCAN_CHARS = 65536;
const MAX_OFX_TAG_LENGTH = 512;

export class ImportLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportLimitError';
  }
}

export class ImportValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportValidationError';
  }
}

export function sanitizeImportDescription(
  raw: string,
  fallback: string
): string {
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  if (!collapsed) return fallback;
  return collapsed.slice(0, MAX_IMPORT_DESCRIPTION_LENGTH).trim() || fallback;
}

export function decodeOfxEntities(value: string): string {
  return value.replace(
    /&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,
    (match, entity: string) => {
      const lower = entity.toLowerCase();
      if (lower === 'amp') return '&';
      if (lower === 'lt') return '<';
      if (lower === 'gt') return '>';
      if (lower === 'quot') return '"';
      if (lower === 'apos') return "'";
      if (lower === 'nbsp') return ' ';
      if (lower.startsWith('#x')) {
        const code = Number.parseInt(lower.slice(2), 16);
        if (Number.isFinite(code) && code >= 0x20 && code <= 0x10ffff) {
          return String.fromCodePoint(code);
        }
        return match;
      }
      if (lower.startsWith('#')) {
        const code = Number.parseInt(lower.slice(1), 10);
        if (Number.isFinite(code) && code >= 0x20 && code <= 0x10ffff) {
          return String.fromCodePoint(code);
        }
        return match;
      }
      return match;
    }
  );
}

export function detectCsvDelimiter(content: string): string {
  const start = content.startsWith('\uFEFF') ? 1 : 0;
  const end = Math.min(content.length, start + MAX_CSV_DETECT_SCAN_CHARS);
  let pos = start;
  let firstLine = '';

  while (pos < end) {
    let nl = content.indexOf('\n', pos);
    if (nl === -1 || nl > end) nl = end;
    const rawLine = content.slice(pos, nl).replace(/\r$/, '');
    if (rawLine.trim().length > 0) {
      firstLine = rawLine;
      break;
    }
    pos = nl + 1;
  }

  if (!firstLine) return ',';

  const semicolons = (firstLine.match(/;/g) || []).length;
  const commas = (firstLine.match(/,/g) || []).length;
  const tabs = (firstLine.match(/\t/g) || []).length;

  if (semicolons >= commas && semicolons >= tabs && semicolons > 0) return ';';
  if (tabs > commas && tabs > semicolons) return '\t';
  return ',';
}

export function parseCsvMatrix(
  content: string,
  delimiter?: string,
  maxRows = MAX_IMPORT_ROWS + 1
): string[][] {
  const clean = content.replace(/^\uFEFF/, '');
  const sep = delimiter || detectCsvDelimiter(clean);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  const pushRow = (candidate: string[]) => {
    if (!candidate.some((cell) => cell !== '')) return;
    if (rows.length >= maxRows) {
      throw new ImportLimitError(
        `Limite máximo de ${MAX_IMPORT_ROWS} linhas por importação.`
      );
    }
    rows.push(candidate);
  };

  const pushCell = () => {
    if (row.length >= MAX_CSV_COLUMNS) {
      throw new ImportLimitError(
        `Limite máximo de ${MAX_CSV_COLUMNS} colunas por linha no CSV.`
      );
    }
    row.push(field.trim());
    field = '';
  };

  const appendChar = (ch: string) => {
    if (field.length >= MAX_CSV_CELL_LENGTH) {
      throw new ImportLimitError(
        `Limite máximo de ${MAX_CSV_CELL_LENGTH} caracteres por célula no CSV.`
      );
    }
    field += ch;
  };

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        appendChar('"');
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        appendChar(ch);
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === sep) {
      pushCell();
    } else if (ch === '\r' && next === '\n') {
      pushCell();
      pushRow(row);
      row = [];
      i++;
    } else if (ch === '\n' || ch === '\r') {
      pushCell();
      pushRow(row);
      row = [];
    } else {
      appendChar(ch);
    }
  }

  pushCell();
  pushRow(row);

  return rows;
}

export function guessCsvMapping(headers: string[]): CsvColumnMapping {
  const norm = headers.map((h) => normalizeText(h));
  const findHeader = (candidates: string[], fallbackIdx: number) => {
    for (const c of candidates) {
      const idx = norm.findIndex((h) => h === c || h.includes(c));
      if (idx !== -1) return headers[idx];
    }
    return headers[Math.min(fallbackIdx, Math.max(0, headers.length - 1))] || '';
  };

  return {
    dateColumn: findHeader(['data', 'date', 'dt', 'dia', 'lancamento'], 0),
    descriptionColumn: findHeader(
      ['descricao', 'historico', 'titulo', 'title', 'memo', 'estabelecimento', 'nome', 'description'],
      1
    ),
    amountColumn: findHeader(['valor', 'amount', 'quantia', 'preco', 'total'], 2),
    typeColumn: (() => {
      const idx = norm.findIndex((h) =>
        ['tipo', 'type', 'natureza', 'd/c', 'operacao'].some((c) => h === c)
      );
      return idx !== -1 ? headers[idx] : undefined;
    })(),
    invertSign: false,
  };
}

export function previewCsvImport(
  db: AppDatabase,
  params: {
    content: string;
    mapping?: Partial<CsvColumnMapping>;
    targetAccountId?: string | null;
    targetCreditCardId?: string | null;
  }
): {
  headers: string[];
  mapping: CsvColumnMapping;
  rows: ParsedImportRow[];
  invalidRowCount: number;
  delimiter: string;
  autoDetected: boolean;
} {
  const delimiter = detectCsvDelimiter(params.content);
  const matrix = parseCsvMatrix(params.content, delimiter);
  if (matrix.length < 2) {
    return {
      headers: matrix[0] || [],
      mapping: { dateColumn: '', descriptionColumn: '', amountColumn: '' },
      rows: [],
      invalidRowCount: 0,
      delimiter,
      autoDetected: false,
    };
  }

  const headers = matrix[0];
  const guessed = guessCsvMapping(headers);
  const mapping: CsvColumnMapping = {
    dateColumn: params.mapping?.dateColumn || guessed.dateColumn,
    descriptionColumn:
      params.mapping?.descriptionColumn || guessed.descriptionColumn,
    amountColumn: params.mapping?.amountColumn || guessed.amountColumn,
    typeColumn:
      params.mapping?.typeColumn !== undefined
        ? params.mapping.typeColumn || undefined
        : guessed.typeColumn,
    invertSign: params.mapping?.invertSign ?? false,
  };

  const dateIdx = headers.indexOf(mapping.dateColumn);
  const descIdx = headers.indexOf(mapping.descriptionColumn);
  const amountIdx = headers.indexOf(mapping.amountColumn);
  const typeIdx = mapping.typeColumn ? headers.indexOf(mapping.typeColumn) : -1;

  const targetId = params.targetCreditCardId || params.targetAccountId || 'none';
  const parsed: Omit<ParsedImportRow, 'isDuplicate'>[] = [];
  let invalidRowCount = 0;

  for (let i = 1; i < matrix.length; i++) {
    const cells = matrix[i];
    const rawDate = dateIdx >= 0 ? cells[dateIdx] || '' : '';
    const rawDesc = descIdx >= 0 ? cells[descIdx] || '' : '';
    const rawAmount = amountIdx >= 0 ? cells[amountIdx] || '' : '';
    const rawType = typeIdx >= 0 ? normalizeText(cells[typeIdx] || '') : '';

    const isoDate = parseFlexibleDateToISO(rawDate);
    let signedCents = parseBRLToCents(rawAmount);

    if (!isoDate || signedCents === 0) {
      invalidRowCount++;
      continue;
    }

    const trimmedAmount = rawAmount.trim();
    if (
      signedCents > 0 &&
      !trimmedAmount.includes('-') &&
      /[\d.,]\s*D$/i.test(trimmedAmount)
    ) {
      signedCents = -signedCents;
    }

    if (mapping.invertSign) {
      signedCents = -signedCents;
    }

    let type: 'income' | 'expense' = signedCents < 0 ? 'expense' : 'income';
    if (rawType) {
      if (['d', 'debito', 'despesa', 'saida', 'expense', 'debit'].includes(rawType)) {
        type = 'expense';
      } else if (['c', 'credito', 'receita', 'entrada', 'income', 'credit'].includes(rawType)) {
        type = 'income';
      }
    }

    const amountCents = Math.abs(signedCents);
    const description = sanitizeImportDescription(
      rawDesc,
      'Lançamento importado'
    );
    const importHash = buildImportHash({
      targetId,
      date: isoDate,
      amountCents,
      type,
      description,
    });

    parsed.push({
      rowIndex: i,
      date: isoDate,
      description,
      amountCents,
      type,
      importHash,
    });
  }

  const distinctCoreColumns =
    dateIdx >= 0 &&
    descIdx >= 0 &&
    amountIdx >= 0 &&
    new Set([dateIdx, descIdx, amountIdx]).size === 3;
  const autoDetected =
    headers.length >= 3 &&
    distinctCoreColumns &&
    parsed.length > 0 &&
    parsed.length >= invalidRowCount;

  return {
    headers,
    mapping,
    rows: markDuplicates(db, parsed),
    invalidRowCount,
    delimiter,
    autoDetected,
  };
}

function extractOfxTag(block: string, tag: string): string | null {
  // Suporta OFX 2.x XML (<TAG>val</TAG>) e OFX 1.x SGML (<TAG>val\n)
  const xmlRegex = new RegExp(`<${tag}>([^<]*)</${tag}>`, 'i');
  const xmlMatch = xmlRegex.exec(block);
  if (xmlMatch) {
    return decodeOfxEntities(xmlMatch[1].trim()).slice(0, MAX_OFX_TAG_LENGTH);
  }

  const sgmlRegex = new RegExp(`<${tag}>([^\\r\\n<]+)`, 'i');
  const sgmlMatch = sgmlRegex.exec(block);
  if (sgmlMatch) {
    return decodeOfxEntities(sgmlMatch[1].trim()).slice(0, MAX_OFX_TAG_LENGTH);
  }

  return null;
}

function parseOfxWithStats(
  content: string,
  targetId: string,
  invertSign = false,
  maxRows = MAX_IMPORT_ROWS
): { rows: Omit<ParsedImportRow, 'isDuplicate'>[]; invalidRowCount: number } {
  const blocks =
    content.match(
      /<STMTTRN>[\s\S]*?(?:<\/STMTTRN>|(?=<STMTTRN>|<\/BANKTRANLIST>|$))/gi
    ) || [];
  if (blocks.length > maxRows) {
    throw new ImportLimitError(
      `Limite máximo de ${maxRows} linhas por importação.`
    );
  }
  const rows: Omit<ParsedImportRow, 'isDuplicate'>[] = [];
  let invalidRowCount = 0;

  blocks.forEach((block, idx) => {
    const rawDate = extractOfxTag(block, 'DTPOSTED') || '';
    const rawAmount = extractOfxTag(block, 'TRNAMT') || '';
    const fitId = extractOfxTag(block, 'FITID');
    const memo = extractOfxTag(block, 'MEMO');
    const name = extractOfxTag(block, 'NAME');
    const trnType = (extractOfxTag(block, 'TRNTYPE') || '').toUpperCase();

    const isoDate = parseFlexibleDateToISO(rawDate);
    let signedCents = parseBRLToCents(rawAmount);
    if (!isoDate || signedCents === 0) {
      invalidRowCount++;
      return;
    }

    if (invertSign) signedCents = -signedCents;

    let type: 'income' | 'expense' = signedCents < 0 ? 'expense' : 'income';
    if (trnType === 'DEBIT' && signedCents > 0 && !invertSign) {
      // Alguns bancos exportam valor positivo com TRNTYPE=DEBIT
      type = 'expense';
    }

    const rawDescription = [name, memo]
      .filter(Boolean)
      .filter((v, i, arr) => arr.indexOf(v) === i)
      .join(' - ');
    const description = sanitizeImportDescription(
      rawDescription,
      'Lançamento OFX'
    );

    const amountCents = Math.abs(signedCents);
    const importHash = buildImportHash({
      targetId,
      date: isoDate,
      amountCents,
      type,
      description,
      fitId,
    });

    rows.push({
      rowIndex: idx + 1,
      date: isoDate,
      description,
      amountCents,
      type,
      importHash,
      fitId,
    });
  });

  return { rows, invalidRowCount };
}

export function parseOfxTransactions(
  content: string,
  targetId: string,
  invertSign = false,
  maxRows = MAX_IMPORT_ROWS
): Omit<ParsedImportRow, 'isDuplicate'>[] {
  return parseOfxWithStats(content, targetId, invertSign, maxRows).rows;
}

export function previewOfxImport(
  db: AppDatabase,
  params: {
    content: string;
    targetAccountId?: string | null;
    targetCreditCardId?: string | null;
    invertSign?: boolean;
  }
): { rows: ParsedImportRow[]; invalidRowCount: number } {
  const targetId = params.targetCreditCardId || params.targetAccountId || 'none';
  const { rows: parsed, invalidRowCount } = parseOfxWithStats(
    params.content,
    targetId,
    Boolean(params.invertSign)
  );
  return { rows: markDuplicates(db, parsed), invalidRowCount };
}

function markDuplicates(
  db: AppDatabase,
  rows: Omit<ParsedImportRow, 'isDuplicate'>[]
): ParsedImportRow[] {
  if (rows.length === 0) return [];
  const hashes = Array.from(new Set(rows.map((r) => r.importHash)));

  const existingHashes = new Set<string>();
  // Consulta em chunks para evitar limite de parâmetros SQLite
  for (let i = 0; i < hashes.length; i += 200) {
    const slice = hashes.slice(i, i + 200);
    const found = db
      .select({ importHash: transactions.importHash })
      .from(transactions)
      .where(inArray(transactions.importHash, slice))
      .all();
    for (const row of found) {
      if (row.importHash) existingHashes.add(row.importHash);
    }
  }

  const seenInBatch = new Set<string>();
  return rows.map((r) => {
    const isDuplicate = existingHashes.has(r.importHash) || seenInBatch.has(r.importHash);
    seenInBatch.add(r.importHash);
    return { ...r, isDuplicate };
  });
}

export class ImportNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportNotFoundError';
  }
}

export class ImportConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportConflictError';
  }
}

export function commitImportBatch(
  db: AppDatabase,
  userId: string,
  input: {
    filename: string;
    format: 'csv' | 'ofx';
    targetAccountId?: string | null;
    targetCreditCardId?: string | null;
    skipDuplicates: boolean;
    rows: Array<{
      date: string;
      description: string;
      amountCents: number;
      type: 'income' | 'expense';
      categoryId?: string | null;
      importHash: string;
      selected: boolean;
    }>;
  }
): { batchId: string; importedRows: number; skippedDuplicates: number } {
  const card = input.targetCreditCardId
    ? db
        .select()
        .from(creditCards)
        .where(eq(creditCards.id, input.targetCreditCardId))
        .get()
    : null;
  if (input.targetCreditCardId && !card) {
    throw new ImportNotFoundError('Cartão de destino não encontrado.');
  }
  if (card?.archived) {
    throw new ImportValidationError(
      'O cartão de destino está arquivado. Selecione um cartão ativo.'
    );
  }

  if (!card && input.targetAccountId) {
    const account = db
      .select({ id: accounts.id, archived: accounts.archived })
      .from(accounts)
      .where(eq(accounts.id, input.targetAccountId))
      .get();
    if (!account) {
      throw new ImportNotFoundError('Conta de destino não encontrada.');
    }
    if (account.archived) {
      throw new ImportValidationError(
        'A conta de destino está arquivada. Selecione uma conta ativa.'
      );
    }
  }

  const selectedRows = input.rows.filter((r) => r.selected);
  const categoryIds = Array.from(
    new Set(
      selectedRows
        .map((r) => r.categoryId)
        .filter((id): id is string => Boolean(id))
    )
  );
  if (categoryIds.length > 0) {
    const validCatTypes = new Map<string, string>();
    for (let i = 0; i < categoryIds.length; i += 200) {
      const slice = categoryIds.slice(i, i + 200);
      const existingCats = db
        .select({ id: categories.id, type: categories.type })
        .from(categories)
        .where(inArray(categories.id, slice))
        .all();
      for (const c of existingCats) validCatTypes.set(c.id, c.type);
    }
    for (const row of selectedRows) {
      if (!row.categoryId) continue;
      const catType = validCatTypes.get(row.categoryId);
      if (!catType) {
        throw new ImportNotFoundError('Categoria selecionada não encontrada.');
      }
      if (catType !== row.type) {
        throw new ImportValidationError(
          `Categoria incompatível com o tipo do lançamento "${row.description}".`
        );
      }
    }
  }
  const hashes = Array.from(new Set(selectedRows.map((r) => r.importHash)));
  const existingHashes = new Set<string>();

  for (let i = 0; i < hashes.length; i += 200) {
    const slice = hashes.slice(i, i + 200);
    const found = db
      .select({ importHash: transactions.importHash })
      .from(transactions)
      .where(inArray(transactions.importHash, slice))
      .all();
    for (const f of found) {
      if (f.importHash) existingHashes.add(f.importHash);
    }
  }

  const now = new Date().toISOString();
  const batchId = crypto.randomUUID();
  let importedRows = 0;
  let skippedDuplicates = 0;
  const seen = new Set<string>();

  db.transaction((tx) => {
    tx.insert(importBatches)
      .values({
        id: batchId,
        userId,
        filename: input.filename,
        format: input.format,
        targetAccountId: card ? null : input.targetAccountId || null,
        targetCreditCardId: card ? card.id : null,
        totalRows: selectedRows.length,
        importedRows: 0,
        skippedDuplicates: 0,
        createdAt: now,
      })
      .run();

    for (const r of selectedRows) {
      const dup = existingHashes.has(r.importHash) || seen.has(r.importHash);
      if (dup && input.skipDuplicates) {
        skippedDuplicates++;
        continue;
      }
      seen.add(r.importHash);

      const billingMonth = card
        ? calculateBillingMonth(r.date, card.closingDay, card.dueDay)
        : null;

      tx.insert(transactions)
        .values({
          id: crypto.randomUUID(),
          userId,
          type: r.type,
          description: r.description,
          amountCents: r.amountCents,
          date: r.date,
          competenceMonth: billingMonth || r.date.slice(0, 7),
          billingMonth,
          status: 'paid',
          paidAt: r.date,
          accountId: card ? null : input.targetAccountId || null,
          destinationAccountId: null,
          creditCardId: card ? card.id : null,
          categoryId: r.categoryId || null,
          importBatchId: batchId,
          importHash: r.importHash,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      importedRows++;
    }

    tx.update(importBatches)
      .set({ importedRows, skippedDuplicates })
      .where(eq(importBatches.id, batchId))
      .run();
  });

  return { batchId, importedRows, skippedDuplicates };
}

export function listImportBatches(db: AppDatabase) {
  return db
    .select()
    .from(importBatches)
    .orderBy(desc(importBatches.createdAt))
    .limit(20)
    .all();
}

export function rollbackImportBatch(db: AppDatabase, batchId: string): void {
  db.transaction((tx) => {
    const batchTxIds = tx
      .select({ id: transactions.id })
      .from(transactions)
      .where(eq(transactions.importBatchId, batchId))
      .all()
      .map((r) => r.id);

    if (batchTxIds.length > 0) {
      for (let i = 0; i < batchTxIds.length; i += 200) {
        const slice = batchTxIds.slice(i, i + 200);
        const linkedPayment = tx
          .select({ id: obligationPayments.id })
          .from(obligationPayments)
          .where(inArray(obligationPayments.transactionId, slice))
          .limit(1)
          .get();
        if (linkedPayment) {
          throw new ImportConflictError(
            'Este lote possui lançamentos vinculados a quitações de compromissos. Estorne a quitação antes de desfazer o lote.'
          );
        }
      }
    }

    tx.delete(transactions)
      .where(eq(transactions.importBatchId, batchId))
      .run();
    tx.delete(importBatches).where(eq(importBatches.id, batchId)).run();
  });
}
