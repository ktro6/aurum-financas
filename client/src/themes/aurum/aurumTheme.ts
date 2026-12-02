import { defineTheme } from '@astryxdesign/core/theme';
import { neutralTheme } from '@astryxdesign/theme-neutral';

/**
 * Tema customizado Aurum Finanças para o design system Astryx.
 * Preserva a identidade executiva Obsidiana Fosca + Ouro Champagne (escuro)
 * e Marfim Quente + Ouro Antigo (claro) com contraste WCAG AA+.
 */
export const aurumTheme = defineTheme({
  name: 'aurum',
  extends: neutralTheme,

  typography: {
    scale: { base: 14, ratio: 1.2 },
    body: {
      family: 'Plus Jakarta Sans',
      fallbacks:
        '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    },
    heading: {
      family: 'Plus Jakarta Sans',
      fallbacks:
        '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
      weights: { 1: 'bold', 2: 'bold', 3: 'bold', 4: 'semibold' },
    },
    code: {
      family: 'Plus Jakarta Sans',
      fallbacks: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    },
  },

  motion: {
    fast: 120,
    medium: 200,
    slow: 500,
    ratio: 0.75,
  },

  tokens: {
    // Superfícies (light / dark)
    '--color-background-body': ['#f7f6f2', '#18181b'],
    '--color-background-surface': ['#ffffff', '#202024'],
    '--color-background-card': ['#ffffff', '#202024'],
    '--color-background-popover': ['#ffffff', '#202024'],
    '--color-background-muted': ['#f1efe9', '#28282e'],

    // Acento Ouro Antigo / Ouro Champagne
    '--color-accent': ['#9e6f1e', '#ddb15b'],
    '--color-accent-muted': [
      'rgba(158, 111, 30, 0.14)',
      'rgba(221, 177, 91, 0.16)',
    ],
    '--color-on-accent': ['#ffffff', '#141416'],
    '--color-text-accent': ['#9e6f1e', '#ddb15b'],
    '--color-icon-accent': ['#9e6f1e', '#ddb15b'],

    // Neutros & Overlays
    '--color-neutral': ['rgba(23, 23, 26, 0.06)', 'rgba(245, 245, 247, 0.09)'],
    '--color-overlay': ['rgba(23, 23, 26, 0.52)', 'rgba(0, 0, 0, 0.72)'],
    '--color-overlay-hover': [
      'rgba(23, 23, 26, 0.05)',
      'rgba(245, 245, 247, 0.06)',
    ],
    '--color-overlay-pressed': [
      'rgba(23, 23, 26, 0.1)',
      'rgba(245, 245, 247, 0.12)',
    ],

    // Texto & Ícones (WCAG AA+)
    '--color-text-primary': ['#17171a', '#f5f5f7'],
    '--color-text-secondary': ['#43434c', '#b8b8c4'],
    '--color-text-disabled': ['#8a8a94', '#6b6b78'],
    '--color-icon-primary': ['#17171a', '#f5f5f7'],
    '--color-icon-secondary': ['#5c5c66', '#9a9aa6'],
    '--color-icon-disabled': ['#8a8a94', '#6b6b78'],

    // Bordas, Skeleton & Track
    '--color-border': ['#e3ded4', '#2f2f37'],
    '--color-border-emphasized': ['#c4bcb0', '#4e4e5a'],
    '--color-skeleton': ['#e8e4dc', '#2c2c34'],
    '--color-track': ['#e3ded4', '#32323c'],

    // Semântica Financeira (Info = Ouro, Success = Esmeralda, Warning = Âmbar, Error = Rubi)
    '--color-info': ['#9e6f1e', '#ddb15b'],
    '--color-info-muted': [
      'rgba(158, 111, 30, 0.12)',
      'rgba(221, 177, 91, 0.16)',
    ],
    '--color-on-info': ['#ffffff', '#141416'],
    '--color-on-info-muted': ['#7d5614', '#ecd08c'],
    '--color-text-info': ['#8b6018', '#ddb15b'],

    '--color-success': ['#17824a', '#52c785'],
    '--color-success-muted': [
      'rgba(23, 130, 74, 0.12)',
      'rgba(82, 199, 133, 0.16)',
    ],
    '--color-on-success': ['#ffffff', '#0b1f14'],
    '--color-on-success-muted': ['#116237', '#78dfa4'],
    '--color-text-success': ['#17824a', '#52c785'],

    '--color-warning': ['#b47806', '#eab308'],
    '--color-warning-muted': [
      'rgba(180, 120, 6, 0.14)',
      'rgba(234, 179, 8, 0.16)',
    ],
    '--color-on-warning': ['#ffffff', '#141416'],
    '--color-on-warning-muted': ['#855604', '#facc15'],
    '--color-text-warning': ['#9a6505', '#eab308'],

    '--color-error': ['#c72c2c', '#f06565'],
    '--color-error-muted': [
      'rgba(199, 44, 44, 0.12)',
      'rgba(240, 101, 101, 0.18)',
    ],
    '--color-on-error': ['#ffffff', '#141416'],
    '--color-on-error-muted': ['#9f1f1f', '#ff9e9e'],
    '--color-text-error': ['#c72c2c', '#f06565'],

    // Anel de foco dourado
    '--focus-outline-width': '2px',
    '--focus-outline-color': 'var(--color-accent)',
    '--focus-outline-offset': '2px',

    // Bordas arredondadas equilibradas com DESIGN.md
    '--radius-inner': '0.375rem',
    '--radius-element': '0.5rem',
    '--radius-container': '0.75rem',
    '--radius-page': '1rem',

    // Realce de foco em inputs usando dourado Aurum
    '--shadow-inset-hover':
      'inset 0px 0px 0px 1px light-dark(#c4bcb0, #4e4e5a)',
    '--shadow-inset-selected':
      'inset 0px 0px 0px 2px light-dark(rgba(158, 111, 30, 0.45), rgba(221, 177, 91, 0.5))',
  },

  components: {
    button: {
      'variant:destructive': {
        backgroundColor: 'var(--color-error)',
        color: 'var(--color-on-error)',
      },
    },
    dialog: {
      base: {
        backgroundColor: 'var(--color-background-surface)',
        border: '1px solid var(--color-border)',
      },
    },
    'segmented-control': {
      base: {
        backgroundColor: 'var(--color-background-muted)',
        border: '1px solid var(--color-border)',
      },
    },
    'segmented-control-item': {
      selected: {
        backgroundColor: 'var(--color-background-surface)',
        color: 'var(--color-text-primary)',
        boxShadow: '0 1px 2px rgba(0, 0, 0, 0.16)',
      },
    },
  },
});
