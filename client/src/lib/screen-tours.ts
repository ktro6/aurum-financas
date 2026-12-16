export interface ScreenTourStep {
  id: string;
  /** Seletor CSS do elemento real na tela (ex.: [data-tour="..."]). */
  selector?: string;
  /** Seletor alternativo caso o principal não esteja no DOM. */
  fallbackSelector?: string;
  /** Quando true, o passo é omitido automaticamente se o alvo não existir na tela. */
  optional?: boolean;
  /** Rótulo curto da categoria do passo (ex.: "Decisão diária", "Ação rápida"). */
  kicker: string;
  /** Título curto e direto do passo. */
  title: string;
  /** Explicação direta do que esse bloco mostra ou faz (1-2 frases). */
  summary: string;
  /** Dica didática prática de uso no dia a dia. */
  tip: string;
  /** Sugestão opcional de interação ao vivo com o elemento destacado. */
  tryIt?: string;
}

export interface ScreenTourNextTab {
  label: string;
  to: string;
}

export interface ScreenTourDefinition {
  id: string;
  screenName: string;
  subtitle: string;
  steps: ScreenTourStep[];
  nextTab?: ScreenTourNextTab;
}

export interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export type TourCardPlacement =
  | { mode: 'bottom-sheet' }
  | { mode: 'centered' }
  | {
      mode: 'floating';
      top: number;
      left: number;
      side: 'below' | 'above' | 'right' | 'left' | 'docked';
    };

export const SCREEN_TOURS: Record<string, ScreenTourDefinition> = {
  dashboard: {
    id: 'dashboard',
    screenName: 'Visão Geral',
    subtitle: 'Leitura rápida de quanto você pode gastar hoje e o que exige atenção.',
    steps: [
      {
        id: 'dash-free-now',
        selector: '[data-tour="dashboard-free-now"]',
        kicker: 'Decisão diária',
        title: 'Quanto você pode gastar agora',
        summary:
          'O "Livre agora" soma apenas suas contas líquidas e já desconta as faturas do ciclo atual e as despesas de conta pendentes do mês.',
        tip: 'Contas de investimento e reserva ficam de fora para não inflar o dinheiro disponível no dia a dia.',
      },
      {
        id: 'dash-due-soon',
        selector: '[data-tour="dashboard-due-soon"]',
        kicker: 'Próximos 7 dias',
        title: 'Vence em breve (e atrasos)',
        summary:
          'Lista em ordem de urgência todas as faturas fechadas em aberto ou atrasadas e as despesas de conta que vencem nos próximos 7 dias.',
        tip: 'Você pode dar baixa ou pagar uma fatura direto por aqui usando os botões da lista.',
        tryIt: 'Faturas atrasadas aparecem no topo em vermelho para você nunca perder um prazo.',
      },
      {
        id: 'dash-kpis',
        selector: '[data-tour="dashboard-kpis"]',
        kicker: 'Resumo do mês',
        title: 'Indicadores clicáveis do período',
        summary:
          'Mostra Receitas, Despesas e Próximas Faturas do mês selecionado no seletor acima, sem contar transferências nem pagamentos de fatura em dobro.',
        tip: 'Clique em qualquer um destes 3 cartões para abrir o extrato já filtrado ou ir direto às faturas.',
      },
      {
        id: 'dash-health',
        selector: '[data-tour="dashboard-health"]',
        kicker: 'Saúde financeira',
        title: 'Reserva de Emergência e 6 Baldes',
        summary:
          'À esquerda você acompanha quantos meses de custo de vida sua reserva cobre; à direita, como sua renda está distribuída nos 6 baldes.',
        tip: 'Clique em qualquer um dos blocos para ajustar sua meta de reserva ou os percentuais da renda.',
      },
      {
        id: 'dash-cards',
        selector: '[data-tour="dashboard-cards"]',
        optional: true,
        kicker: 'Cartões de crédito',
        title: 'Fatura fechada vs. aberta',
        summary:
          'Separa o valor que já fechou para pagar (com a data de vencimento) do que ainda está acumulando no ciclo aberto.',
        tip: 'Clique em qualquer linha para abrir os lançamentos daquela fatura específica.',
      },
      {
        id: 'dash-recent',
        selector: '[data-tour="dashboard-recent"]',
        kicker: 'Movimento diário',
        title: 'Últimos lançamentos pela data real',
        summary:
          'Exibe suas movimentações mais recentes imediatamente após salvar — mesmo compras no cartão que vão cair na fatura do mês seguinte.',
        tip: 'Para ver gráficos de 6 meses e despesas por categoria, expanda "Análises e Histórico" logo abaixo.',
      },
      {
        id: 'dash-quick-add',
        selector: '[data-tour="global-quick-add"]',
        kicker: 'Atalho rápido',
        title: 'Lance em segundos de qualquer tela',
        summary:
          'Este botão dourado abre o lançamento rápido para despesas, receitas, parcelamentos e transferências.',
        tip: 'No teclado, basta apertar N em qualquer tela para abrir o formulário instantaneamente.',
      },
    ],
  },

  'wallet-contas': {
    id: 'wallet-contas',
    screenName: 'Carteira · Contas',
    subtitle: 'Organize contas bancárias, dinheiro, poupança e investimentos.',
    nextTab: { label: 'Próxima aba: Cartões', to: '/carteira?tab=cartoes' },
    steps: [
      {
        id: 'wallet-tabs',
        selector: '[data-tour="wallet-tabs"]',
        kicker: 'Navegação',
        title: 'Contas, Cartões e Faturas em um só lugar',
        summary:
          'Use estas abas para alternar entre seus saldos bancários, o limite dos cartões e o detalhamento mensal de cada fatura.',
        tip: 'O seletor de mês à direita muda o período exibido nas faturas sem afetar o saldo real das contas.',
      },
      {
        id: 'wallet-kpis',
        selector: '[data-tour="wallet-kpis"]',
        kicker: 'Panorama geral',
        title: 'Saldo consolidado, faturas e limite',
        summary:
          'Resume o patrimônio líquido das contas incluídas no total, o aberto em faturas do mês e o limite ainda disponível nos cartões.',
        tip: 'Contas marcadas como "oculta no total" continuam funcionando, mas não entram nessa soma.',
      },
      {
        id: 'wallet-accounts-list',
        selector: '[data-tour="wallet-accounts-list"]',
        kicker: 'Gestão de contas',
        title: 'Saldos automáticos e regra do "Livre agora"',
        summary:
          'Cada conta soma automaticamente o saldo inicial com seus lançamentos pagos. Ao editar, você define se ela compõe o "Livre agora".',
        tip: 'Encerrou uma conta antiga? Use "Arquivar" para tirá-la dos formulários preservando todo o histórico.',
      },
    ],
  },

  'wallet-cartoes': {
    id: 'wallet-cartoes',
    screenName: 'Carteira · Cartões',
    subtitle: 'Controle limite utilizado, fechamento e ciclo de cada cartão.',
    nextTab: { label: 'Próxima aba: Faturas', to: '/carteira?tab=faturas' },
    steps: [
      {
        id: 'wallet-cards-kpis',
        selector: '[data-tour="wallet-kpis"]',
        kicker: 'Limite global',
        title: 'Limite disponível somado',
        summary:
          'O limite livre desconta automaticamente todas as compras e parcelas ainda não pagas em cada cartão ativo.',
        tip: 'Assim que você registra o pagamento de uma fatura, o limite é liberado na hora.',
      },
      {
        id: 'wallet-cards-header',
        selector: '[data-tour="wallet-cards-header"]',
        kicker: 'Ciclo automático',
        title: 'Fechamento e vencimento definem a fatura',
        summary:
          'Ao cadastrar um cartão, os dias de fechamento e vencimento calculam sozinhos em qual fatura cada compra (ou parcela) entra.',
        tip: 'Configure uma conta padrão de pagamento no cartão para quitar faturas em apenas 1 clique.',
      },
      {
        id: 'wallet-cards-grid',
        selector: '[data-tour="wallet-cards-grid"]',
        optional: true,
        kicker: 'Leitura direta',
        title: 'Fatura fechada vs. aberta em cada cartão',
        summary:
          'Cada card mostra a barra de uso do limite e separa o valor fechado (pronto para pagar) do valor aberto em acumulação.',
        tip: 'Clique direto na linha da fatura ou em "Ver próxima fatura" para abrir os lançamentos daquele ciclo.',
      },
    ],
  },

  'wallet-faturas': {
    id: 'wallet-faturas',
    screenName: 'Carteira · Faturas',
    nextTab: { label: 'Próxima aba: Dívidas', to: '/carteira?tab=compromissos' },
    subtitle: 'Confira os gastos do ciclo e pague a fatura sem dupla contagem.',
    steps: [
      {
        id: 'wallet-inv-selector',
        selector: '[data-tour="wallet-invoice-selector"]',
        fallbackSelector: '[data-tour="wallet-faturas-section"]',
        kicker: 'Seleção rápida',
        title: 'Cartão e atalhos Fechada / Aberta',
        summary:
          'Ao abrir esta aba, o Aurum já seleciona a próxima fatura a pagar. Alterne entre cartões ou pule direto para a fatura fechada ou aberta.',
        tip: 'Você também pode usar o seletor de mês no topo para consultar faturas passadas ou parcelas futuras.',
      },
      {
        id: 'wallet-inv-detail',
        selector: '[data-tour="wallet-invoice-detail"]',
        optional: true,
        kicker: 'Sem dupla contagem',
        title: 'Pague a fatura em 1 clique',
        summary:
          'Aqui ficam todas as compras à vista, parcelas e pagamentos daquele ciclo. O botão "Pagar fatura" já vem pré-preenchido com o valor em aberto.',
        tip: 'O pagamento debita sua conta bancária sem duplicar as despesas nos relatórios, pois cada compra já foi contabilizada.',
      },
    ],
  },


  'wallet-compromissos': {
    id: 'wallet-compromissos',
    screenName: 'Carteira · Dívidas',
    subtitle: 'Acompanhe parcelas em aberto e registre quitações.',
    steps: [
      {
        id: 'debt-summary',
        selector: '[data-tour="debt-summary"]',
        kicker: 'Visão geral',
        title: 'Total em aberto',
        summary: 'Veja quanto ainda falta pagar. O total reúne as parcelas pendentes de todos os compromissos.',
        tip: 'Use Novo compromisso para cadastrar uma compra antiga e indicar as primeiras parcelas já pagas.',
      },
      {
        id: 'debt-list',
        selector: '[data-tour="debt-list"]',
        kicker: 'Acompanhamento',
        title: 'Em aberto e quitadas',
        summary: 'Alterne entre os dois filtros para consultar os próximos vencimentos e o histórico de quitações.',
        tip: 'Abra Ver cronograma para conferir cada parcela da dívida.',
      },
      {
        id: 'debt-payment',
        selector: '[data-tour="debt-payment"]',
        optional: true,
        kicker: 'Quitação',
        title: 'Quitar parcelas juntas',
        summary: 'Selecione as parcelas e confira o total e o impacto no saldo antes de confirmar.',
        tip: 'Use a opção de pagamento já refletido no saldo para evitar um segundo desconto na conta.',
      },
    ],
  },

  'transactions-lancamentos': {
    id: 'transactions-lancamentos',
    screenName: 'Extrato · Lançamentos',
    subtitle: 'Pesquise, filtre, dê baixa e edite movimentações do mês.',
    nextTab: {
      label: 'Próxima aba: Recorrências',
      to: '/lancamentos?tab=recorrencias',
    },
    steps: [
      {
        id: 'tx-tabs',
        selector: '[data-tour="tx-tabs"]',
        kicker: 'Navegação',
        title: 'Extrato do mês e Contas Fixas',
        summary:
          'Alterne entre todos os lançamentos do mês escolhido e as regras de contas recorrentes e assinaturas.',
        tip: 'Use o seletor de mês à direita para consultar meses anteriores ou conferir lançamentos futuros já agendados.',
      },
      {
        id: 'tx-filters',
        selector: '[data-tour="tx-filters"]',
        kicker: 'Busca e filtros',
        title: 'Encontre qualquer lançamento em segundos',
        summary:
          'Pesquise por descrição, categoria, conta ou cartão e combine filtros rápidos como Despesas, Receitas, Parceladas ou Pendentes.',
        tip: 'O filtro "Pendentes" ajuda a revisar rapidamente o que ainda falta pagar ou receber no mês.',
        tryIt: 'Experimente clicar em qualquer chip de filtro para testar ao vivo.',
      },
      {
        id: 'tx-totals',
        selector: '[data-tour="tx-totals"]',
        kicker: 'Totais vivos',
        title: 'Soma automática do que está filtrado',
        summary:
          'Receitas, Despesas e Balanço refletem exatamente o filtro atual — sempre ignorando transferências e pagamentos de fatura.',
        tip: 'Ótimo para descobrir quanto você gastou em uma busca específica (ex.: digitando "Uber" ou "Mercado").',
      },
      {
        id: 'tx-table',
        selector: '[data-tour="tx-table"]',
        kicker: 'Ações rápidas',
        title: 'Baixa em 1 clique e edição inteligente',
        summary:
          'Clique no selo "Pago / Pendente" para alternar o status na hora. Ao editar a data ou o cartão de uma compra à vista, a fatura é recalculada automaticamente.',
        tip: 'Em compras parceladas, o menu de exclusão permite apagar apenas uma parcela ou o parcelamento inteiro.',
      },
    ],
  },

  'transactions-recorrencias': {
    id: 'transactions-recorrencias',
    screenName: 'Extrato · Recorrências',
    subtitle: 'Automatize salário, aluguel, contas fixas e assinaturas.',
    steps: [
      {
        id: 'tx-rec-header',
        selector: '[data-tour="tx-recurring-header"]',
        kicker: 'Automação',
        title: 'Contas fixas lançadas automaticamente',
        summary:
          'Cadastre despesas ou receitas semanais, mensais ou anuais uma única vez. O Aurum gera as ocorrências do mês automaticamente ao abrir o painel ou extrato.',
        tip: 'Se quiser antecipar ou conferir manualmente um mês futuro, use o botão "Sincronizar".',
      },
      {
        id: 'tx-rec-body',
        selector: '[data-tour="tx-recurring-body"]',
        kicker: 'Sem retrabalho',
        title: 'Excluiu um mês? Ele não volta',
        summary:
          'Cada regra mostra frequência, valor e conta/cartão vinculados. Você pode pausar, editar ou remover uma regra sem apagar lançamentos antigos.',
        tip: 'Se você apagar uma ocorrência pontual no extrato (ex.: cancelou naquele mês), o sistema registra e não recria sozinho.',
      },
    ],
  },

  'budget-divisao': {
    id: 'budget-divisao',
    screenName: 'Orçamento · 6 Baldes',
    subtitle: 'Divida sua renda em percentuais e acompanhe sua Liberdade Financeira.',
    nextTab: {
      label: 'Próxima aba: Tetos por Categoria',
      to: '/orcamento?tab=orcamento',
    },
    steps: [
      {
        id: 'budget-tabs',
        selector: '[data-tour="budget-tabs"]',
        kicker: 'Planejamento',
        title: 'Três visões do seu orçamento',
        summary:
          'Comece pela Divisão da Renda (%) nos 6 Baldes, detalhe limites em Tetos por Categoria e organize a estrutura em Categorias.',
        tip: 'Tudo aqui responde ao seletor de mês no canto direito para você comparar sua evolução mês a mês.',
      },
      {
        id: 'auvp-kpis',
        selector: '[data-tour="auvp-kpis"]',
        kicker: 'Renda-base inteligente',
        title: 'Base de cálculo transparente + meta de investimento',
        summary:
          'A renda-base usa o realizado do mês, receitas recorrentes previstas ou o mês anterior (sempre indicado no selo) para evitar metas zeradas no início do mês.',
        tip: 'Clique em "Ajustar" se preferir fixar manualmente uma renda-base para o cálculo dos baldes.',
      },
      {
        id: 'auvp-buckets',
        selector: '[data-tour="auvp-buckets"]',
        kicker: 'Os 6 Baldes',
        title: 'Distribuição automática por categoria e aportes',
        summary:
          'Cada gasto cai no balde da sua categoria. Transferências para contas de Investimento entram automaticamente em Liberdade Financeira e aportes em caixinhas vão para Metas.',
        tip: 'Clique em "Configurar % e Renda" para adaptar os percentuais dos 6 baldes à sua realidade.',
      },
    ],
  },

  'budget-orcamento': {
    id: 'budget-orcamento',
    screenName: 'Orçamento · Tetos',
    subtitle: 'Defina limites mensais individuais para categorias específicas.',
    nextTab: {
      label: 'Próxima aba: Categorias',
      to: '/orcamento?tab=categorias',
    },
    steps: [
      {
        id: 'budget-caps-kpis',
        selector: '[data-tour="budget-caps-kpis"]',
        kicker: 'Visão consolidada',
        title: 'Planejado, Realizado e Margem',
        summary:
          'Compara a soma de todos os tetos definidos no mês com o total já gasto nessas categorias, mostrando quanto ainda resta de folga.',
        tip: 'Gastos em subcategorias são somados automaticamente no teto da categoria pai.',
      },
      {
        id: 'budget-caps-list',
        selector: '[data-tour="budget-caps-list"]',
        kicker: 'Controle visual',
        title: 'Semáforo de limites por categoria',
        summary:
          'As barras mudam de cor conforme o uso: verde até 75%, amarelo até 95% e vermelho acima de 100%.',
        tip: 'No início de cada mês, clique em "Copiar mês anterior" para trazer todos os seus tetos em 1 clique.',
      },
    ],
  },

  'budget-categorias': {
    id: 'budget-categorias',
    screenName: 'Orçamento · Categorias',
    subtitle: 'Personalize categorias, subcategorias e o vínculo com os 6 baldes.',
    steps: [
      {
        id: 'budget-cat-card',
        selector: '[data-tour="budget-categories-card"]',
        kicker: 'Organização',
        title: 'Hierarquia e mapeamento dos 6 baldes',
        summary:
          'Alterne entre categorias de Despesas e Receitas, crie subcategorias e defina cores, ícones e a qual dos 6 baldes cada despesa pertence.',
        tip: 'Manter todas as categorias de despesa vinculadas a um balde evita alertas de "lançamentos sem balde".',
      },
    ],
  },

  goals: {
    id: 'goals',
    screenName: 'Metas & Reserva',
    subtitle: 'Proteja seu custo de vida e acompanhe o progresso das suas caixinhas.',
    steps: [
      {
        id: 'goals-emergency',
        selector: '[data-tour="goals-emergency"]',
        kicker: 'Segurança',
        title: 'Termômetro da Reserva de Emergência',
        summary:
          'Calcula quantos meses do seu custo de vida estão cobertos somando as contas e metas que você escolher.',
        tip: 'Clique em "Configurar" no card para ajustar a meta em meses (ex.: 6 ou 12 meses) ou a base de custo mensal.',
      },
      {
        id: 'goals-kpis',
        selector: '[data-tour="goals-kpis"]',
        kicker: 'Progresso global',
        title: 'Quanto você já acumulou em metas',
        summary:
          'Consolida o valor guardado em todas as suas caixinhas, o objetivo somado e a quantidade de metas ativas.',
        tip: 'Aportes em metas são contabilizados automaticamente no balde "Metas" da Divisão da Renda.',
      },
      {
        id: 'goals-grid',
        selector: '[data-tour="goals-grid"]',
        kicker: 'Caixinhas na prática',
        title: 'Aportes, resgates e controle lógico',
        summary:
          'Em cada meta você acompanha o percentual concluído, o histórico e pode registrar aportes ou resgates.',
        tip: 'Ao aportar, escolha se quer apenas marcar o valor na meta (controle lógico) ou também gerar a transferência real entre contas.',
      },
    ],
  },

  'settings-importar': {
    id: 'settings-importar',
    screenName: 'Configurações · Importar',
    subtitle: 'Traga extratos CSV ou OFX do seu banco com proteção contra duplicatas.',
    nextTab: {
      label: 'Próxima aba: Backup & Exportação',
      to: '/ferramentas?tab=backup',
    },
    steps: [
      {
        id: 'settings-tabs',
        selector: '[data-tour="settings-tabs"]',
        kicker: 'Ferramentas',
        title: 'Importação, Backup e Conta',
        summary:
          'Reúne todas as rotinas de entrada e saída de dados do seu livro financeiro, além do gerenciamento de usuários.',
        tip: 'Você também pode chegar direto a qualquer uma dessas abas pela Paleta de Comandos (Ctrl+K).',
      },
      {
        id: 'settings-import-card',
        selector: '[data-tour="settings-import-card"]',
        kicker: 'Importação segura',
        title: 'Prévia inteligente com detecção de duplicatas',
        summary:
          'Escolha a conta ou cartão de destino e envie seu arquivo CSV ou OFX. O sistema lê as colunas, identifica duplicatas automaticamente e deixa você revisar antes de salvar.',
        tip: 'Linhas já existentes na base vêm desmarcadas por padrão para evitar lançamentos repetidos.',
      },
      {
        id: 'settings-import-history',
        selector: '[data-tour="settings-import-history"]',
        optional: true,
        kicker: 'Rede de segurança',
        title: 'Desfaça um lote inteiro em 1 clique',
        summary:
          'Cada arquivo importado fica registrado aqui com a contagem de itens importados e duplicatas ignoradas.',
        tip: 'Importou na conta errada? Clique em "Desfazer lote" e os lançamentos e saldos voltam exatamente como estavam.',
      },
    ],
  },

  'settings-backup': {
    id: 'settings-backup',
    screenName: 'Configurações · Backup',
    subtitle: 'Exporte seus dados quando quiser em SQLite, JSON ou CSV.',
    nextTab: {
      label: 'Próxima aba: Conta & Família',
      to: '/ferramentas?tab=usuarios',
    },
    steps: [
      {
        id: 'settings-backup-grid',
        selector: '[data-tour="settings-backup-grid"]',
        kicker: 'Seus dados são seus',
        title: 'Três formatos de backup e exportação',
        summary:
          'Baixe um snapshot íntegro do banco SQLite (.db), uma cópia estruturada em JSON ou uma planilha CSV pronta para Excel e LibreOffice.',
        tip: 'Faça um download periódico do arquivo .db para manter uma cópia local completa de segurança.',
      },
    ],
  },

  'settings-usuarios': {
    id: 'settings-usuarios',
    screenName: 'Configurações · Conta & Família',
    subtitle: 'Gerencie sua senha e o acesso compartilhado da família.',
    nextTab: {
      label: 'Próxima aba: MCP & Agentes',
      to: '/ferramentas?tab=mcp',
    },
    steps: [
      {
        id: 'settings-users-grid',
        selector: '[data-tour="settings-users-grid"]',
        kicker: 'Acesso e segurança',
        title: 'Senha pessoal e membros da família',
        summary:
          'Atualize sua senha quando precisar e, se tiver perfil administrador, adicione ou remova membros familiares compartilhando o mesmo livro financeiro.',
        tip: 'Cada pessoa entra com seu próprio e-mail e senha mantendo os dados sincronizados no mesmo espaço.',
      },
    ],
  },

  'settings-mcp': {
    id: 'settings-mcp',
    screenName: 'Configurações · MCP & Agentes',
    subtitle: 'Conecte Meta Muse, Muse Code, Claude e outros agentes com segurança.',
    steps: [
      {
        id: 'settings-mcp-panel',
        selector: '[data-tour="settings-mcp-panel"]',
        kicker: 'Integração IA segura',
        title: 'Tokens com escopos, OAuth 2.1 e auditoria',
        summary:
          'Copie o endpoint Streamable HTTP, gere tokens com escopos mínimos (leitura, escrita ou exclusão), acompanhe clientes OAuth e revise o log de auditoria.',
        tip: 'Comece com escopo mcp:read para testar seus agentes sem risco de alterar lançamentos.',
      },
    ],
  },
};

/**
 * Resolve o roteiro interativo mais adequado para a rota e aba atuais.
 */
export function resolveScreenTour(
  pathname: string,
  search = ''
): ScreenTourDefinition {
  const cleanPath = pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(search);
  const tab = params.get('tab');

  if (cleanPath === '/') {
    return SCREEN_TOURS.dashboard;
  }

  if (cleanPath === '/carteira') {
    if (tab === 'cartoes') return SCREEN_TOURS['wallet-cartoes'];
    if (tab === 'faturas') return SCREEN_TOURS['wallet-faturas'];
    if (tab === 'compromissos') return SCREEN_TOURS['wallet-compromissos'];
    return SCREEN_TOURS['wallet-contas'];
  }

  if (cleanPath === '/lancamentos') {
    if (tab === 'recorrencias') return SCREEN_TOURS['transactions-recorrencias'];
    return SCREEN_TOURS['transactions-lancamentos'];
  }

  if (cleanPath === '/orcamento') {
    if (tab === 'orcamento') return SCREEN_TOURS['budget-orcamento'];
    if (tab === 'categorias') return SCREEN_TOURS['budget-categorias'];
    return SCREEN_TOURS['budget-divisao'];
  }

  if (cleanPath === '/metas') {
    return SCREEN_TOURS.goals;
  }

  if (cleanPath === '/ferramentas') {
    if (tab === 'backup') return SCREEN_TOURS['settings-backup'];
    if (tab === 'usuarios') return SCREEN_TOURS['settings-usuarios'];
    if (tab === 'mcp') return SCREEN_TOURS['settings-mcp'];
    return SCREEN_TOURS['settings-importar'];
  }

  return SCREEN_TOURS.dashboard;
}

/**
 * Calcula a melhor posição do card didático sem cortar fora da viewport.
 */
export function computeTourCardPosition(args: {
  targetRect: SpotlightRect | null;
  viewport: { width: number; height: number };
  cardSize: { width: number; height: number };
  topOffset?: number;
  margin?: number;
  gap?: number;
}): TourCardPlacement {
  const {
    targetRect,
    viewport,
    cardSize,
    topOffset = 68,
    margin = 16,
    gap = 14,
  } = args;

  if (viewport.width < 640) {
    return { mode: 'bottom-sheet' };
  }

  if (!targetRect) {
    return { mode: 'centered' };
  }

  const maxLeft = Math.max(margin, viewport.width - cardSize.width - margin);
  const maxTop = Math.max(topOffset, viewport.height - cardSize.height - margin);
  const clamp = (val: number, min: number, max: number) =>
    Math.min(max, Math.max(min, val));

  const targetBottom = targetRect.top + targetRect.height;
  const targetRight = targetRect.left + targetRect.width;
  const targetCenterX = targetRect.left + targetRect.width / 2;
  const targetCenterY = targetRect.top + targetRect.height / 2;

  const spaceBelow = viewport.height - targetBottom - gap - margin;
  const spaceAbove = targetRect.top - gap - topOffset;
  const spaceRight = viewport.width - targetRight - gap - margin;
  const spaceLeft = targetRect.left - gap - margin;

  if (spaceBelow >= cardSize.height) {
    return {
      mode: 'floating',
      side: 'below',
      top: clamp(targetBottom + gap, topOffset, maxTop),
      left: clamp(targetCenterX - cardSize.width / 2, margin, maxLeft),
    };
  }

  if (spaceAbove >= cardSize.height) {
    return {
      mode: 'floating',
      side: 'above',
      top: clamp(targetRect.top - gap - cardSize.height, topOffset, maxTop),
      left: clamp(targetCenterX - cardSize.width / 2, margin, maxLeft),
    };
  }

  if (spaceRight >= cardSize.width) {
    return {
      mode: 'floating',
      side: 'right',
      top: clamp(targetCenterY - cardSize.height / 2, topOffset, maxTop),
      left: clamp(targetRight + gap, margin, maxLeft),
    };
  }

  if (spaceLeft >= cardSize.width) {
    return {
      mode: 'floating',
      side: 'left',
      top: clamp(targetCenterY - cardSize.height / 2, topOffset, maxTop),
      left: clamp(targetRect.left - gap - cardSize.width, margin, maxLeft),
    };
  }

  // Fallback seguro quando o bloco ocupa quase a tela inteira: ancora no canto inferior direito
  return {
    mode: 'floating',
    side: 'docked',
    top: maxTop,
    left: maxLeft,
  };
}
