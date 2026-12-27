import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  SCREEN_TOURS,
  computeTourCardPosition,
  resolveScreenTour,
} from '@/lib/screen-tours';

function collectClientSource(dir: string): string[] {
  const files: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectClientSource(full));
    } else if (entry.name.endsWith('.tsx') || entry.name.endsWith('.ts')) {
      files.push(full);
    }
  }
  return files;
}

describe('screen-tours - resolução contextual e posicionamento do card', () => {
  it('resolve corretamente cada tela e aba principal do aplicativo', () => {
    expect(resolveScreenTour('/').id).toBe('dashboard');
    expect(resolveScreenTour('/carteira').id).toBe('wallet-contas');
    expect(resolveScreenTour('/carteira', '?tab=cartoes').id).toBe('wallet-cartoes');
    expect(resolveScreenTour('/carteira', '?tab=faturas').id).toBe('wallet-faturas');
    expect(resolveScreenTour('/carteira', '?tab=compromissos').id).toBe('wallet-compromissos');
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
    expect(resolveScreenTour('/ferramentas', '?tab=alertas').id).toBe(
      'settings-alertas'
    );
    expect(resolveScreenTour('/ferramentas', '?tab=mcp').id).toBe(
      'settings-mcp'
    );
    expect(resolveScreenTour('/rota-desconhecida').id).toBe('dashboard');
  });

  it('mantém todos os roteiros completos, com IDs únicos e links de próxima aba válidos', () => {
    const seenIds = new Set<string>();
    for (const tour of Object.values(SCREEN_TOURS)) {
      expect(tour.steps.length).toBeGreaterThan(0);
      expect(tour.subtitle.trim().length).toBeGreaterThan(10);
      for (const step of tour.steps) {
        expect(seenIds.has(step.id)).toBe(false);
        seenIds.add(step.id);
        expect(step.title.trim().length).toBeGreaterThan(3);
        expect(step.summary.trim().length).toBeGreaterThan(10);
        expect(step.tip.trim().length).toBeGreaterThan(10);
      }

      if (tour.nextTab) {
        const [pathName, query] = tour.nextTab.to.split('?');
        const nextTour = resolveScreenTour(pathName, query ? `?${query}` : '');
        expect(nextTour.id).not.toBe(tour.id);
      }
    }
  });

  it('garante que todo seletor data-tour referenciado existe no código-fonte do cliente', () => {
    const clientSrc = path.resolve(process.cwd(), 'client/src');
    const sourceText = collectClientSource(clientSrc)
      .filter((file) => !file.endsWith('screen-tours.ts'))
      .map((file) => fs.readFileSync(file, 'utf8'))
      .join('\n');

    const referencedSelectors = new Set<string>();
    for (const tour of Object.values(SCREEN_TOURS)) {
      for (const step of tour.steps) {
        for (const selector of [step.selector, step.fallbackSelector]) {
          if (!selector) continue;
          const match = selector.match(/\[data-tour="([^"]+)"\]/);
          if (match) referencedSelectors.add(match[1]);
        }
      }
    }

    expect(referencedSelectors.size).toBeGreaterThan(25);
    for (const attr of referencedSelectors) {
      expect(
        sourceText.includes(`data-tour="${attr}"`) ||
          sourceText.includes(`dataTour="${attr}"`) ||
          sourceText.includes(`'${attr}'`),
        `Seletor data-tour="${attr}" não encontrado em client/src/`
      ).toBe(true);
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

    // Alvo alto à esquerda -> posiciona à direita
    const right = computeTourCardPosition({
      targetRect: { top: 100, left: 20, width: 420, height: 600 },
      viewport: { width: 1280, height: 800 },
      cardSize: { width: 380, height: 260 },
    });
    expect(right.mode).toBe('floating');
    if (right.mode === 'floating') {
      expect(right.side).toBe('right');
      expect(right.left).toBeGreaterThanOrEqual(454);
      expect(right.left + 380).toBeLessThanOrEqual(1280 - 16);
    }

    // Alvo alto à direita -> posiciona à esquerda
    const left = computeTourCardPosition({
      targetRect: { top: 100, left: 820, width: 420, height: 600 },
      viewport: { width: 1280, height: 800 },
      cardSize: { width: 380, height: 260 },
    });
    expect(left.mode).toBe('floating');
    if (left.mode === 'floating') {
      expect(left.side).toBe('left');
      expect(left.left + 380).toBeLessThanOrEqual(820);
      expect(left.left).toBeGreaterThanOrEqual(16);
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
