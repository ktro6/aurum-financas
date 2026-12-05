import { z } from 'zod';
import { addMonthsISO } from './formatters.js';

const cents = z.number().int().positive().max(100_000_000_000);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(value + 'T00:00:00Z');
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}, 'Data inválida.');

export const obligationSchema = z.object({
  id: z.string().uuid(),
  description: z.string().trim().min(1).max(140),
  creditor: z.string().trim().min(1).max(100),
  source: z.string().trim().min(1).max(100),
  purchaseDate: date,
  firstDueDate: date,
  totalCents: cents,
  count: z.number().int().min(1).max(120),
  historicalCount: z.number().int().min(0).max(120),
}).refine((value) => value.historicalCount <= value.count &&
  value.totalCents >= value.count && value.firstDueDate >= value.purchaseDate,
  'Confira as datas, o valor e o número de parcelas.');

export type ObligationInput = z.infer<typeof obligationSchema>;

export function buildObligationSchedule(input: ObligationInput) {
  const baseCents = Math.floor(input.totalCents / input.count);
  return Array.from({ length: input.count }, (_, index) => {
    const dueDate = addMonthsISO(input.firstDueDate, index);
    return {
      number: index + 1,
      amountCents: baseCents + Number(index < input.totalCents % input.count),
      dueDate,
      competenceMonth: dueDate.slice(0, 7),
      historicalPaid: index < input.historicalCount,
    };
  });
}

export const obligationPaymentSchema = z.object({
  requestKey: z.string().uuid(),
  paidDate: date,
  source: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('new'), accountId: z.string().min(1) }),
    z.object({ kind: z.literal('existing'), transactionId: z.string().min(1) }),
    z.object({ kind: z.literal('historical') }),
  ]),
  allocations: z.array(z.object({
    number: z.number().int().positive(),
    amountCents: cents,
  })).min(1).max(120),
}).refine((value) => new Set(value.allocations.map((entry) => entry.number)).size ===
  value.allocations.length, 'Selecione cada parcela uma única vez.');

export type ObligationPaymentInput = z.infer<typeof obligationPaymentSchema>;

export interface ObligationView {
  id: string;
  description: string;
  creditor: string;
  source: string;
  purchaseDate: string;
  openCents: number;
  installments: (ReturnType<typeof buildObligationSchedule>[number] & { openCents: number })[];
  payments: { id: string; paidDate: string; amountCents: number; origin: ObligationPaymentInput['source']['kind']; reversedAt: string | null }[];
}
