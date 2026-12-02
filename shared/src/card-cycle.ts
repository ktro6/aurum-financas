import {
  addMonthsYM,
  clampDayToMonth,
  daysInMonth,
  formatMonthShortBR,
  getTodayISO,
} from './formatters.js';

/**
 * Calcula o mês da fatura ("YYYY-MM") de uma compra no cartão de crédito,
 * seguindo o padrão bancário brasileiro:
 * 1. Compra em dia < closingDay -> fecha no mês da compra; dia >= closingDay -> fecha no mês seguinte.
 * 2. Se dueDay > closingDay -> vence no mesmo mês do fechamento; se dueDay <= closingDay -> vence no mês seguinte.
 */
export function calculateBillingMonth(
  purchaseDateISO: string,
  closingDay: number,
  dueDay: number
): string {
  const [yStr, mStr, dStr] = purchaseDateISO.split('-');
  const year = Number(yStr);
  const month = Number(mStr); // 1..12
  const day = Number(dStr);

  const effectiveClosingDay = Math.min(closingDay, daysInMonth(year, month));
  const purchaseYM = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;

  const closingYM =
    day < effectiveClosingDay ? purchaseYM : addMonthsYM(purchaseYM, 1);

  if (dueDay > closingDay) {
    return closingYM;
  }
  return addMonthsYM(closingYM, 1);
}

/**
 * Retorna as datas exatas de fechamento e vencimento para uma fatura ("YYYY-MM").
 */
export function getInvoiceDates(
  billingMonth: string,
  closingDay: number,
  dueDay: number
): { closingDate: string; dueDate: string } {
  const [dueY, dueM] = billingMonth.split('-').map(Number);
  const dueDate = clampDayToMonth(dueY, dueM, dueDay);

  const closingYM =
    dueDay > closingDay ? billingMonth : addMonthsYM(billingMonth, -1);
  const [closeY, closeM] = closingYM.split('-').map(Number);
  const closingDate = clampDayToMonth(closeY, closeM, closingDay);

  return { closingDate, dueDate };
}

/**
 * Formata data ISO "YYYY-MM-DD" para "dd/mm".
 */
export function formatDayMonthBR(isoDate: string | null | undefined): string {
  if (!isoDate) return '—';
  const match = /^\d{4}-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return isoDate;
  return `${match[2]}/${match[1]}`;
}

/**
 * Gera a prévia amigável de em qual fatura uma compra no cartão entrará:
 * "Entra na fatura de MMM/AA (vence dd/mm)".
 */
export function formatInvoiceNotice(
  purchaseDateISO: string,
  closingDay: number,
  dueDay: number
): {
  billingMonth: string;
  closingDate: string;
  dueDate: string;
  label: string;
} {
  const billingMonth = calculateBillingMonth(
    purchaseDateISO,
    closingDay,
    dueDay
  );
  const { closingDate, dueDate } = getInvoiceDates(
    billingMonth,
    closingDay,
    dueDay
  );
  const label = `Entra na fatura de ${formatMonthShortBR(billingMonth)} (vence ${formatDayMonthBR(dueDate)})`;

  return {
    billingMonth,
    closingDate,
    dueDate,
    label,
  };
}

/**
 * Calcula os dois ciclos operacionais correntes do cartão em relação a `todayISO`:
 * - `openBillingMonth`: fatura aberta acumulando compras feitas hoje.
 * - `closedBillingMonth`: fatura mais recente já fechada (imediatamente anterior à aberta).
 */
export function getCardCurrentCycles(
  closingDay: number,
  dueDay: number,
  todayISO = getTodayISO()
): {
  openBillingMonth: string;
  openClosingDate: string;
  openDueDate: string;
  closedBillingMonth: string;
  closedClosingDate: string;
  closedDueDate: string;
} {
  const openBillingMonth = calculateBillingMonth(todayISO, closingDay, dueDay);
  const openDates = getInvoiceDates(openBillingMonth, closingDay, dueDay);

  const closedBillingMonth = addMonthsYM(openBillingMonth, -1);
  const closedDates = getInvoiceDates(closedBillingMonth, closingDay, dueDay);

  return {
    openBillingMonth,
    openClosingDate: openDates.closingDate,
    openDueDate: openDates.dueDate,
    closedBillingMonth,
    closedClosingDate: closedDates.closingDate,
    closedDueDate: closedDates.dueDate,
  };
}
