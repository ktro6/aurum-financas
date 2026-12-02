const MONTHS_PT_BR = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
] as const;

const MONTHS_SHORT_PT_BR = [
  'Jan',
  'Fev',
  'Mar',
  'Abr',
  'Mai',
  'Jun',
  'Jul',
  'Ago',
  'Set',
  'Out',
  'Nov',
  'Dez',
] as const;

/**
 * Formata um valor inteiro em centavos para moeda brasileira (ex: 123456 -> "R$ 1.234,56").
 */
export function formatBRL(
  cents: number,
  options?: { showSign?: boolean; compact?: boolean }
): string {
  const safeCents = Number.isFinite(cents) ? Math.round(cents) : 0;
  const isNegative = safeCents < 0;
  const absCents = Math.abs(safeCents);

  if (options?.compact && absCents >= 100_000_00) {
    const millions = absCents / 100_000_000;
    const formatted = millions.toFixed(1).replace('.', ',');
    const sign = isNegative ? '-' : options?.showSign && safeCents > 0 ? '+' : '';
    return `${sign}R$ ${formatted}M`;
  }

  const reais = Math.floor(absCents / 100);
  const centavos = String(absCents % 100).padStart(2, '0');
  const reaisFormatted = reais
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');

  const sign = isNegative ? '-' : options?.showSign && safeCents > 0 ? '+' : '';
  return `${sign}R$ ${reaisFormatted},${centavos}`;
}

/**
 * Formata centavos para edição em input (ex: 123456 -> "1.234,56").
 */
export function formatCentsForInput(cents: number): string {
  const safeCents = Number.isFinite(cents) ? Math.round(cents) : 0;
  const isNegative = safeCents < 0;
  const absCents = Math.abs(safeCents);
  const reais = Math.floor(absCents / 100);
  const centavos = String(absCents % 100).padStart(2, '0');
  const reaisFormatted = reais
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${isNegative ? '-' : ''}${reaisFormatted},${centavos}`;
}

/**
 * Converte string monetária em BRL ou formato numérico para centavos inteiros.
 * Aceita: "R$ 1.234,56", "1234,56", "1234.56", "-50,25", "100".
 */
export function parseBRLToCents(raw: string | number): number {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return 0;
    return Math.round(raw * 100);
  }

  const trimmed = raw.trim();
  if (!trimmed) return 0;

  const isNegative = trimmed.includes('-') || (trimmed.startsWith('(') && trimmed.endsWith(')'));
  // Remove símbolo de moeda, espaços e parênteses
  const cleaned = trimmed.replace(/[R$\s()+\-]/g, '');
  if (!cleaned) return 0;

  let normalized: string;
  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');

  if (hasComma && hasDot) {
    // Decide qual é o separador decimal pelo último que aparece
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      // Formato BR: 1.234,56
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      // Formato US: 1,234.56
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (hasComma) {
    // Ex: 1234,56 ou 10,5
    normalized = cleaned.replace(',', '.');
  } else if (hasDot) {
    // Verifica se o ponto é milhar (ex: 1.000) ou decimal (ex: 10.50)
    const parts = cleaned.split('.');
    if (parts.length === 2 && parts[1].length <= 2) {
      normalized = cleaned;
    } else {
      normalized = cleaned.replace(/\./g, '');
    }
  } else {
    normalized = cleaned;
  }

  const value = Number.parseFloat(normalized);
  if (!Number.isFinite(value)) return 0;

  const cents = Math.round(Math.abs(value) * 100);
  return isNegative ? -cents : cents;
}

/**
 * Formata data ISO "YYYY-MM-DD" para "DD/MM/AAAA".
 */
export function formatDateBR(isoDate: string | null | undefined): string {
  if (!isoDate) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return isoDate;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

/**
 * Converte data "DD/MM/AAAA" ou "YYYY-MM-DD" ou "YYYYMMDD" para "YYYY-MM-DD".
 */
export function parseFlexibleDateToISO(input: string): string | null {
  const s = input.trim();
  if (!s) return null;

  // YYYY-MM-DD
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (isValidCalendarDate(y, mo, d)) {
      return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // DD/MM/YYYY ou DD-MM-YYYY
  m = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})/.exec(s);
  if (m) {
    const d = Number(m[1]);
    const mo = Number(m[2]);
    let y = Number(m[3]);
    if (y < 100) y += 2000;
    if (isValidCalendarDate(y, mo, d)) {
      return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // OFX YYYYMMDD...
  m = /^(\d{4})(\d{2})(\d{2})/.exec(s);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (isValidCalendarDate(y, mo, d)) {
      return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  return null;
}

export function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1) return false;
  return day <= daysInMonth(year, month);
}

/**
 * Retorna quantidade de dias no mês (month: 1..12).
 */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Retorna "YYYY-MM-DD" garantindo que o dia não ultrapasse o último dia do mês.
 */
export function clampDayToMonth(year: number, month: number, day: number): string {
  const maxDay = daysInMonth(year, month);
  const clamped = Math.max(1, Math.min(day, maxDay));
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(clamped).padStart(2, '0')}`;
}

/**
 * Soma ou subtrai meses de uma string "YYYY-MM".
 */
export function addMonthsYM(ym: string, delta: number): string {
  const [yStr, mStr] = ym.split('-');
  const year = Number(yStr);
  const month = Number(mStr); // 1..12
  const totalMonths = year * 12 + (month - 1) + delta;
  const nextYear = Math.floor(totalMonths / 12);
  const nextMonth = ((totalMonths % 12) + 12) % 12 + 1;
  return `${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}`;
}

/**
 * Soma meses a uma data ISO "YYYY-MM-DD", ajustando fim de mês (ex: 31/01 + 1 mês = 28/02).
 */
export function addMonthsISO(isoDate: string, delta: number): string {
  const [yStr, mStr, dStr] = isoDate.split('-');
  const nextYM = addMonthsYM(`${yStr}-${mStr}`, delta);
  const [ny, nm] = nextYM.split('-').map(Number);
  return clampDayToMonth(ny, nm, Number(dStr));
}

/**
 * Formata "2026-11" para "Novembro 2026".
 */
export function formatMonthBR(ym: string): string {
  const [yStr, mStr] = ym.split('-');
  const m = Number(mStr);
  if (!yStr || m < 1 || m > 12) return ym;
  return `${MONTHS_PT_BR[m - 1]} ${yStr}`;
}

/**
 * Formata "2026-11" para "Nov/26".
 */
export function formatMonthShortBR(ym: string): string {
  const [yStr, mStr] = ym.split('-');
  const m = Number(mStr);
  if (!yStr || m < 1 || m > 12) return ym;
  return `${MONTHS_SHORT_PT_BR[m - 1]}/${yStr.slice(-2)}`;
}

/**
 * Soma ou subtrai dias de uma data ISO "YYYY-MM-DD" sem desvio de fuso horário.
 */
export function addDaysISO(isoDate: string, deltaDays: number): string {
  const [yStr, mStr, dStr] = isoDate.split('-');
  const dt = new Date(
    Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr) + deltaDays)
  );
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Diferença inteira em dias entre duas datas ISO "YYYY-MM-DD" (target - base).
 */
export function diffDaysISO(baseISO: string, targetISO: string): number {
  const [by, bm, bd] = baseISO.split('-').map(Number);
  const [ty, tm, td] = targetISO.split('-').map(Number);
  const baseMs = Date.UTC(by, bm - 1, bd);
  const targetMs = Date.UTC(ty, tm - 1, td);
  return Math.round((targetMs - baseMs) / (24 * 60 * 60 * 1000));
}

/**
 * Data de hoje no fuso local do ambiente em "YYYY-MM-DD".
 */
export function getTodayISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Mês atual no fuso local em "YYYY-MM".
 */
export function getCurrentYearMonth(): string {
  return getTodayISO().slice(0, 7);
}
