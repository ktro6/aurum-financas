import React, { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeftRight,
  Bell,
  Bot,
  Calculator,
  Compass,
  CreditCard,
  Database,
  FileSpreadsheet,
  HandCoins,
  Home,
  Layers,
  LogOut,
  Moon,
  Plus,
  Receipt,
  Repeat,
  Sun,
  Tag,
  Target,
  Upload,
  Users,
  Wallet,
} from 'lucide-react';
import {
  CommandPalette,
  CommandPaletteFooter,
  CommandPaletteInput,
} from '@astryxdesign/core/CommandPalette';
import {
  createStaticSource,
  type SearchableItem,
} from '@astryxdesign/core/Typeahead';
import { Kbd } from '@astryxdesign/core/Kbd';
import { useAuth } from '@/lib/auth';
import { useTheme } from '@/lib/theme';

interface CommandMeta {
  group: string;
  description?: string;
  shortcut?: string;
  keywords: string[];
  icon: React.ReactNode;
  run: () => void;
}

type CommandItem = SearchableItem<CommandMeta>;

export function GlobalCommandPalette({
  open,
  onOpenChange,
  onQuickAdd,
  onStartTour,
  onLogout,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onQuickAdd: () => void;
  onStartTour?: () => void;
  onLogout: () => void;
}) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { theme, toggleTheme } = useTheme();

  const commands = useMemo<CommandItem[]>(
    () => [
      {
        id: 'action-quick-add',
        label: 'Novo lançamento rápido',
        auxiliaryData: {
          group: 'Ações rápidas',
          description: 'Registrar receita, despesa, parcelamento ou transferência',
          shortcut: 'N',
          keywords: ['novo', 'lancamento', 'despesa', 'receita', 'pix', 'compra', 'adicionar'],
          icon: <Plus className="w-4 h-4 text-[var(--accent-gold)]" />,
          run: onQuickAdd,
        },
      },
      ...(onStartTour
        ? [
            {
              id: 'action-screen-tour',
              label: 'Apresentação interativa desta tela',
              auxiliaryData: {
                group: 'Ações rápidas',
                description: 'Tour direto e didático pelos blocos da tela atual',
                shortcut: '?',
                keywords: [
                  'apresentacao',
                  'tour',
                  'guia',
                  'ajuda',
                  'explicar',
                  'tutorial',
                  'tela',
                  'como usar',
                ],
                icon: <Compass className="w-4 h-4 text-[var(--accent-gold)]" />,
                run: onStartTour,
              },
            },
          ]
        : []),
      {
        id: 'action-theme',
        label:
          theme === 'dark' ? 'Alternar para Modo Claro' : 'Alternar para Modo Escuro',
        auxiliaryData: {
          group: 'Ações rápidas',
          description: 'Troca entre Marfim Quente e Obsidiana Fosca',
          keywords: ['tema', 'escuro', 'claro', 'dark', 'light', 'aparencia'],
          icon:
            theme === 'dark' ? (
              <Sun className="w-4 h-4 text-[var(--accent-gold)]" />
            ) : (
              <Moon className="w-4 h-4 text-[var(--accent-gold)]" />
            ),
          run: toggleTheme,
        },
      },
      ...(user?.role === 'admin'
        ? [
            {
              id: 'action-backup-db',
              label: 'Baixar backup SQLite (.db)',
              auxiliaryData: {
                group: 'Ações rápidas',
                description: 'Snapshot íntegro via VACUUM INTO',
                keywords: ['backup', 'sqlite', 'db', 'download', 'copia'],
                icon: <Database className="w-4 h-4 text-[var(--accent-gold)]" />,
                run: () => {
                  window.location.href = '/api/data/backup/db';
                },
              },
            },
          ]
        : []),
      {
        id: 'action-export-csv',
        label: 'Exportar transações em CSV',
        auxiliaryData: {
          group: 'Ações rápidas',
          description: 'Planilha UTF-8 pronta para Excel / LibreOffice',
          keywords: ['csv', 'exportar', 'planilha', 'excel'],
          icon: <FileSpreadsheet className="w-4 h-4 text-[var(--accent-emerald)]" />,
          run: () => {
            window.location.href = '/api/data/export/csv?month=all';
          },
        },
      },
      {
        id: 'nav-home',
        label: 'Visão Geral (Dashboard)',
        auxiliaryData: {
          group: 'Navegação',
          description: 'Saldo consolidado, gráficos e previsão de faturas',
          keywords: ['home', 'inicio', 'dashboard', 'resumo', 'painel'],
          icon: <Home className="w-4 h-4" />,
          run: () => navigate('/'),
        },
      },
      {
        id: 'nav-accounts',
        label: 'Carteira — Contas',
        auxiliaryData: {
          group: 'Navegação',
          description: 'Contas bancárias, poupança, dinheiro e investimentos',
          keywords: ['contas', 'carteira', 'banco', 'saldo'],
          icon: <Wallet className="w-4 h-4" />,
          run: () => navigate('/carteira?tab=contas'),
        },
      },
      {
        id: 'nav-cards',
        label: 'Carteira — Cartões de Crédito',
        auxiliaryData: {
          group: 'Navegação',
          description: 'Limites disponíveis, fechamento e vencimento',
          keywords: ['cartoes', 'credito', 'limite'],
          icon: <CreditCard className="w-4 h-4" />,
          run: () => navigate('/carteira?tab=cartoes'),
        },
      },
      {
        id: 'nav-invoices',
        label: 'Carteira — Faturas',
        auxiliaryData: {
          group: 'Navegação',
          description: 'Faturas mensais e pagamento sem dupla contagem',
          keywords: ['faturas', 'pagar', 'cartao'],
          icon: <Receipt className="w-4 h-4" />,
          run: () => navigate('/carteira?tab=faturas'),
        },
      },
      {
        id: 'nav-obligations',
        label: 'Carteira — Dívidas',
        auxiliaryData: {
          group: 'Navegação',
          description: 'Compromissos parcelados fora dos cartões e quitações',
          keywords: ['dividas', 'compromissos', 'parcelas', 'emprestimo', 'quitacao'],
          icon: <HandCoins className="w-4 h-4" />,
          run: () => navigate('/carteira?tab=compromissos'),
        },
      },
      {
        id: 'nav-transactions',
        label: 'Extrato & Lançamentos',
        auxiliaryData: {
          group: 'Navegação',
          description: 'Pesquisar, filtrar e editar movimentações do mês',
          keywords: ['extrato', 'transacoes', 'lancamentos', 'historico'],
          icon: <ArrowLeftRight className="w-4 h-4" />,
          run: () => navigate('/lancamentos?tab=lancamentos'),
        },
      },
      {
        id: 'nav-recurring',
        label: 'Contas Fixas & Assinaturas',
        auxiliaryData: {
          group: 'Navegação',
          description: 'Recorrências semanais, mensais e anuais',
          keywords: ['recorrencias', 'fixas', 'assinaturas', 'aluguel', 'salario'],
          icon: <Repeat className="w-4 h-4" />,
          run: () => navigate('/lancamentos?tab=recorrencias'),
        },
      },
      {
        id: 'nav-installments',
        label: 'Compras Parceladas',
        auxiliaryData: {
          group: 'Navegação',
          description: 'Filtrar lançamentos parcelados no extrato do mês',
          keywords: ['parcelas', 'parcelamentos', 'parceladas', 'prestacoes'],
          icon: <Layers className="w-4 h-4" />,
          run: () => navigate('/lancamentos?tab=lancamentos&installments=true'),
        },
      },
      {
        id: 'nav-divisao',
        label: 'Divisão da Renda — 6 Baldes',
        auxiliaryData: {
          group: 'Navegação',
          description: 'Divisão percentual da renda e meta de Liberdade Financeira',
          keywords: ['divisao', 'baldes', 'liberdade', 'financeira', 'orcamento', 'percentual'],
          icon: <Calculator className="w-4 h-4 text-[var(--accent-gold)]" />,
          run: () => navigate('/orcamento?tab=divisao'),
        },
      },
      {
        id: 'nav-budget',
        label: 'Tetos por Categoria',
        auxiliaryData: {
          group: 'Navegação',
          description: 'Limites mensais individuais por categoria de despesa',
          keywords: ['orcamento', 'teto', 'limite', 'gastos'],
          icon: <Calculator className="w-4 h-4" />,
          run: () => navigate('/orcamento?tab=orcamento'),
        },
      },
      {
        id: 'nav-categories',
        label: 'Categorias & Subcategorias',
        auxiliaryData: {
          group: 'Navegação',
          description: 'Personalizar cores, ícones, balde do orçamento e hierarquia',
          keywords: ['categorias', 'subcategorias', 'tags', 'balde'],
          icon: <Tag className="w-4 h-4" />,
          run: () => navigate('/orcamento?tab=categorias'),
        },
      },
      {
        id: 'nav-goals',
        label: 'Reserva de Emergência & Metas',
        auxiliaryData: {
          group: 'Navegação',
          description: 'Termômetro de meses cobertos, objetivos e aportes',
          keywords: ['reserva', 'emergencia', 'termometro', 'metas', 'caixinhas', 'objetivos', 'aportes'],
          icon: <Target className="w-4 h-4" />,
          run: () => navigate('/metas'),
        },
      },
      {
        id: 'nav-import',
        label: 'Importar Extrato CSV / OFX',
        auxiliaryData: {
          group: 'Dados & Conta',
          description: 'Pré-visualização, mapeamento e desfazer lote',
          keywords: ['importar', 'csv', 'ofx', 'extrato', 'banco'],
          icon: <Upload className="w-4 h-4" />,
          run: () => navigate('/ferramentas?tab=importar'),
        },
      },
      {
        id: 'nav-backup',
        label: 'Backup & Exportação',
        auxiliaryData: {
          group: 'Dados & Conta',
          description: 'Downloads de SQLite (.db), JSON e CSV',
          keywords: ['backup', 'exportacao', 'dados'],
          icon: <Database className="w-4 h-4" />,
          run: () => navigate('/ferramentas?tab=backup'),
        },
      },
      {
        id: 'nav-users',
        label: 'Conta & Família',
        auxiliaryData: {
          group: 'Dados & Conta',
          description: 'Alterar senha e gerenciar membros familiares',
          keywords: ['conta', 'familia', 'usuarios', 'senha', 'configuracoes', 'ferramentas'],
          icon: <Users className="w-4 h-4" />,
          run: () => navigate('/ferramentas?tab=usuarios'),
        },
      },
      {
        id: 'nav-alerts',
        label: 'Alertas de Vencimento',
        auxiliaryData: {
          group: 'Dados & Conta',
          description: 'Lembretes internos, Telegram, Discord e Webhook',
          keywords: ['alertas', 'vencimento', 'notificacoes', 'telegram', 'discord', 'webhook', 'ferramentas'],
          icon: <Bell className="w-4 h-4" />,
          run: () => navigate('/ferramentas?tab=alertas'),
        },
      },
      {
        id: 'nav-mcp',
        label: 'MCP & Agentes',
        auxiliaryData: {
          group: 'Dados & Conta',
          description: 'Tokens com escopos, OAuth 2.1 e auditoria de IA',
          keywords: ['mcp', 'agentes', 'ia', 'claude', 'tokens', 'oauth', 'auditoria', 'ferramentas'],
          icon: <Bot className="w-4 h-4" />,
          run: () => navigate('/ferramentas?tab=mcp'),
        },
      },
      {
        id: 'action-logout',
        label: 'Sair da conta',
        auxiliaryData: {
          group: 'Dados & Conta',
          description: 'Encerrar a sessão atual',
          keywords: ['sair', 'logout', 'encerrar'],
          icon: <LogOut className="w-4 h-4 text-[var(--accent-danger)]" />,
          run: onLogout,
        },
      },
    ],
    [navigate, onLogout, onQuickAdd, onStartTour, theme, toggleTheme, user?.role]
  );

  const commandMap = useMemo(() => {
    const map = new Map<string, CommandItem>();
    for (const cmd of commands) map.set(cmd.id, cmd);
    return map;
  }, [commands]);

  const searchSource = useMemo(
    () =>
      createStaticSource(commands, {
        keywords: (item) => item.auxiliaryData?.keywords ?? [],
      }),
    [commands]
  );

  return (
    <CommandPalette<CommandItem>
      isOpen={open}
      onOpenChange={onOpenChange}
      searchSource={searchSource}
      label="Paleta de comandos do Aurum"
      emptySearchText="Nenhum comando encontrado para esta busca."
      emptyBootstrapText="Digite para buscar páginas ou ações..."
      width={580}
      maxHeight={460}
      input={
        <CommandPaletteInput
          placeholder="Ir para tela ou executar ação..."
          label="Buscar comandos e páginas"
        />
      }
      footer={
        <CommandPaletteFooter>
          <div className="flex flex-wrap items-center justify-between gap-3 text-[11px] text-[var(--text-muted)] w-full">
            <span className="inline-flex items-center gap-1.5">
              <Kbd keys="ArrowUp" />
              <Kbd keys="ArrowDown" />
              <span>navegar</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Kbd keys="Enter" />
              <span>executar</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Kbd keys="Escape" />
              <span>fechar</span>
            </span>
          </div>
        </CommandPaletteFooter>
      }
      onValueChange={(selectedId) => {
        const cmd = commandMap.get(selectedId);
        if (cmd?.auxiliaryData) {
          cmd.auxiliaryData.run();
        }
      }}
      renderItem={(item) => (
        <div className="flex items-center justify-between gap-3 w-full py-0.5">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-7 h-7 rounded-md bg-[var(--bg-surface-elevated)] text-[var(--text-secondary)] flex items-center justify-center shrink-0">
              {item.auxiliaryData?.icon}
            </span>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[var(--text-primary)] truncate">
                {item.label}
              </div>
              {item.auxiliaryData?.description && (
                <div className="text-xs text-[var(--text-muted)] truncate">
                  {item.auxiliaryData.description}
                </div>
              )}
            </div>
          </div>
          {item.auxiliaryData?.shortcut && (
            <Kbd keys={item.auxiliaryData.shortcut} />
          )}
        </div>
      )}
    />
  );
}
