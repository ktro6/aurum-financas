import type { AuvpIncomeSource } from '@shared/types';

export function getIncomeSourceBadgeLabel(source: AuvpIncomeSource): string {
  switch (source) {
    case 'actual':
      return 'Base: realizado';
    case 'projected':
      return 'Base: previsto';
    case 'previous_month':
      return 'Base: mês anterior';
    case 'override':
      return 'Base: manual';
    default:
      return 'Sem receita base';
  }
}
