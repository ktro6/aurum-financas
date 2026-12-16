import { describe, expect, it } from 'vitest';
import {
  SCREEN_TOURS,
  computeTourCardPosition,
  resolveScreenTour,
} from '@/lib/screen-tours';

describe('screen-tours - resolução contextual e posicionamento do card', () => {
  it('resolve corretamente cada tela e aba principal do aplicativo', () => {
    expect(resolveScreenTour('/').id).toBe('dashboard');
    expect(resolveScreenTour('/carteira').id).toBe('wallet-contas');
    expect(resolveScreenTour('/carteira', '?tab=cartoes').id).toBe('wallet-cartoes');
    expect(resolveScreenTour('/carteira', '?tab=faturas').id).toBe('wallet-faturas');
    expect(resolveScreenTour("/carteira", "?tab=compromissos").id).toBe("wallet-compromissos");
    expect(resolveScreenTour('/lancamentos').id).toBe('transactions-lancamentos');
    expect(resolveScreenTour('/lancamentos', '?tab=recorrencias').id).toBe(
      'transactions-recorrencias'
    );
    expect(resolveScreenTour('/orcamento').id).toBe('budget-divisao');
    expect(resolveScreenTour('/orcamento', '?tab=orcamento').id).toBe(
      'budget-orcamento'
    );
    expect(resolveScreenTour('/orcamento', '?tab=categorias').id).toBe(
      'budget-categorias'
    );
    expect(resolveScreenTour('/metas').id).toBe('goals');
    expect(resolveScreenTour('/ferramentas').id).toBe('settings-importar');
    expect(resolveScreenTour('/ferramentas', '?tab=backup').id).toBe(
      'settings-backup'
    );
    expect(resolveScreenTour('/ferramentas', '?tab=usuarios').id).toBe(
      'settings-usuarios'
    );
    expect(resolveScreenTour('/ferramentas', '?tab=mcp').id).toBe(
      'settings-mcp'
    );
    expect(resolveScreenTour('/rota-desconhecida').id).toBe('dashboard');
  });

  it('mantém todos os roteiros completos, didáticos e com links de próxima aba válidos', () => {
    for (const tour of Object.values(SCREEN_TOURS)) {
      expect(tour.steps.length).toBeGreaterThan(0);
      for (const step of tour.steps) {
        expect(step.title.trim().length).toBeGreaterThan(3);
        expect(step.summary.trim().length).toBeGreaterThan(10);
        expect(step.tip.trim().length).toBeGreaterThan(10);
      }

      if (tour.nextTab) {
        const [path, query] = tour.nextTab.to.split('?');
        const nextTour = resolveScreenTour(path, query ? `?${query}` : '');
        expect(nextTour.id).not.toBe(tour.id);
      }
    }
  });

  it('posiciona o card corretamente em mobile, sem alvo, abaixo, acima, lateral e docked', () => {
    // Mobile usa bottom-sheet
    expect(
      computeTourCardPosition({
        targetRect: { top: 100, left: 20, width: 320, height: 140 },
        viewport: { width: 390, height: 844 },
        cardSize: { width: 360, height: 240 },
      })
    ).toEqual({ mode: 'bottom-sheet' });

    // Sem alvo -> centralizado
    expect(
      computeTourCardPosition({
        targetRect: null,
        viewport: { width: 1280, height: 800 },
        cardSize: { width: 380, height: 260 },
      })
    ).toEqual({ mode: 'centered' });

    // Espaço livre abaixo -> posiciona abaixo sem sair da tela
    const below = computeTourCardPosition({
      targetRect: { top: 80, left: 100, width: 500, height: 160 },
      viewport: { width: 1280, height: 800 },
      cardSize: { width: 380, height: 260 },
    });
    expect(below.mode).toBe('floating');
    if (below.mode === 'floating') {
      expect(below.side).toBe('below');
      expect(below.top).toBeGreaterThanOrEqual(254);
      expect(below.left).toBeGreaterThanOrEqual(16);
      expect(below.left + 380).toBeLessThanOrEqual(1280 - 16);
    }

    // Alvo na parte inferior -> posiciona acima
    const above = computeTourCardPosition({
      targetRect: { top: 560, left: 120, width: 500, height: 200 },
      viewport: { width: 1280, height: 800 },
      cardSize: { width: 380, height: 260 },
    });
    expect(above.mode).toBe('floating');
    if (above.mode === 'floating') {
      expect(above.side).toBe('above');
      expect(above.top + 260).toBeLessThanOrEqual(560);
    }

    // Alvo ocupando quase a viewport inteira -> fallback docked dentro dos limites
    const docked = computeTourCardPosition({
      targetRect: { top: 70, left: 20, width: 1240, height: 710 },
      viewport: { width: 1280, height: 800 },
      cardSize: { width: 380, height: 260 },
    });
    expect(docked.mode).toBe('floating');
    if (docked.mode === 'floating') {
      expect(docked.side).toBe('docked');
      expect(docked.top).toBeGreaterThanOrEqual(68);
      expect(docked.left).toBeGreaterThanOrEqual(16);
    }
  });
});
