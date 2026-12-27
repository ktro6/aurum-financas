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
    subtitle: 'Veja em segundos quanto você pode gastar hoje e o que precisa de atenção.',
    steps: [
      {
        id: 'dash-free-now',
        selector: '[data-tour="dashboard-free-now"]',
        kicker: 'Decisão diária',
        title: 'Quanto você pode gastar agora',
        summary:
          'Mostra quanto você pode gastar hoje com segurança: soma suas contas do dia a dia e já desconta faturas abertas e contas pendentes deste mês.',
        tip: 'Reservas e investimentos ficam de fora para você não confundir dinheiro guardado com dinheiro para gastar.',
      },
      {
        id: 'dash-due-soon',
        selector: '[data-tour="dashboard-due-soon"]',
        kicker: 'Próximos 7 dias',
        title: 'O que vence em breve',
        summary:
          'Lista, por urgência, as faturas fechadas, as atrasadas e as despesas que vencem nos próximos 7 dias.',
        tip: 'Use os botões da própria lista para pagar ou dar baixa sem sair da tela.',
        tryIt: 'Itens atrasados aparecem no topo, em vermelho.',
      },
      {
        id: 'dash-kpis',
        selector: '[data-tour="dashboard-kpis"]',
        kicker: 'Resumo do mês',
        title: 'Receitas, despesas e faturas',
        summary:
          'Totais do mês escolhido no seletor de mês. Transferências e pagamentos de fatura não são somados duas vezes.',
        tip: 'Clique em um cartão para abrir o extrato já filtrado ou ir direto às faturas.',
      },
      {
        id: 'dash-health',
        selector: '[data-tour="dashboard-health"]',
        kicker: 'Saúde financeira',
        title: 'Reserva de emergência e 6 Baldes',
        summary:
          'À esquerda: por quantos meses sua reserva cobre o custo de vida. À direita: como sua renda se divide nos 6 baldes.',
        tip: 'Clique em um bloco para ajustar a meta da reserva ou os percentuais.',
      },
      {
        id: 'dash-cards',
        selector: '[data-tour="dashboard-cards"]',
        optional: true,
        kicker: 'Cartões de crédito',
        title: 'Fatura fechada e fatura aberta',
        summary:
          'Fechada é a fatura pronta para pagar, com data de vencimento. Aberta é o que ainda está acumulando no ciclo atual.',
        tip: 'Clique em uma linha para ver as compras daquela fatura.',
      },
      {
        id: 'dash-recent',
        selector: '[data-tour="dashboard-recent"]',
        kicker: 'Movimento diário',
        title: 'Últimos lançamentos',
        summary:
          'Mostra suas movimentações mais recentes pela data real da compra, mesmo as que cairão na fatura do mês seguinte.',
        tip: 'Assim você confirma imediatamente que uma despesa foi salva, sem precisar procurar no extrato.',
      },
      {
        id: 'dash-analytics',
        selector: '[data-tour="dashboard-analytics"]',
        kicker: 'Visão de tendência',
        title: 'Análises e histórico de 6 meses',
        summary:
          'Expanda este bloco para comparar receitas e despesas dos últimos 6 meses, ver gastos por categoria e prever faturas futuras.',
        tip: 'Ótimo para identificar em quais categorias o dinheiro mais sai antes do mês terminar.',
      },
      {
        id: 'dash-quick-add',
        selector: '[data-tour="global-quick-add"]',
        kicker: 'Atalho rápido',
        title: 'Registre um lançamento de qualquer tela',
        summary:
          'O botão dourado abre o formulário para despesa, receita, compra parcelada ou transferência.',
        tip: 'Pelo teclado, aperte N em qualquer tela. Ctrl+K abre a busca de comandos.',
      },
    ],
  },

  'wallet-contas': {
    id: 'wallet-contas',
    screenName: 'Carteira · Contas',
    subtitle: 'Cadastre suas contas bancárias, dinheiro, poupança e investimentos.',
    nextTab: { label: 'Próxima aba: Cartões', to: '/carteira?tab=cartoes' },
    steps: [
      {
        id: 'wallet-tabs',
        selector: '[data-tour="wallet-tabs"]',
        kicker: 'Navegação',
        title: 'Quatro abas na Carteira',
        summary:
          'Contas guarda seus saldos, Cartões mostra limites, Faturas detalha cada ciclo e Dívidas acompanha parcelas em aberto.',
        tip: 'O seletor de mês muda só o período das faturas. O saldo das contas é sempre o atual.',
      },
      {
        id: 'wallet-kpis',
        selector: '[data-tour="wallet-kpis"]',
        kicker: 'Panorama geral',
        title: 'Saldo total, faturas e limite',
        summary:
          'Soma o saldo das contas incluídas no total, o valor aberto em faturas no mês e o limite ainda livre nos cartões.',
        tip: 'Uma conta marcada como "oculta no total" continua funcionando, mas fica fora desta soma.',
      },
      {
        id: 'wallet-accounts-list',
        selector: '[data-tour="wallet-accounts-list"]',
        kicker: 'Suas contas',
        title: 'Saldo automático e controle do Livre agora',
        summary:
          'O saldo atual é calculado sozinho: saldo inicial mais lançamentos pagos. Ao editar, escolha se a conta entra no saldo total e no "Livre agora".',
        tip: 'Desmarque "Livre agora" em contas de reserva ou investimento. Se encerrar uma conta, use "Arquivar" para preservar o histórico.',
      },
    ],
  },

  'wallet-cartoes': {
    id: 'wallet-cartoes',
    screenName: 'Carteira · Cartões',
    subtitle: 'Acompanhe limite, fechamento e vencimento de cada cartão.',
    nextTab: { label: 'Próxima aba: Faturas', to: '/carteira?tab=faturas' },
    steps: [
      {
        id: 'wallet-cards-kpis',
        selector: '[data-tour="wallet-kpis"]',
        kicker: 'Limite total',
        title: 'Limite disponível somado',
        summary:
          'O limite livre já desconta as compras e parcelas ainda não pagas de cada cartão ativo.',
        tip: 'Ao registrar o pagamento de uma fatura, o limite volta na hora.',
      },
      {
        id: 'wallet-cards-header',
        selector: '[data-tour="wallet-cards-header"]',
        kicker: 'Ciclo automático',
        title: 'Fechamento e vencimento definem a fatura',
        summary:
          'Com os dias de fechamento e vencimento, o Aurum calcula em qual fatura cada compra cai: antes do fechamento entra na fatura atual; depois, na próxima.',
        tip: 'Defina uma conta padrão de pagamento para quitar a fatura com um clique.',
      },
      {
        id: 'wallet-cards-grid',
        selector: '[data-tour="wallet-cards-grid"]',
        optional: true,
        kicker: 'Cada cartão',
        title: 'Uso do limite e faturas',
        summary:
          'Cada cartão mostra a barra de uso do limite, o valor da fatura fechada (pronta para pagar) e o da aberta (ainda acumulando).',
        tip: 'Clique na fatura ou em "Ver próxima fatura" para abrir as compras daquele ciclo.',
      },
    ],
  },

  'wallet-faturas': {
    id: 'wallet-faturas',
    screenName: 'Carteira · Faturas',
    subtitle: 'Confira os gastos de cada ciclo e pague a fatura sem contar duas vezes.',
    nextTab: { label: 'Próxima aba: Dívidas', to: '/carteira?tab=compromissos' },
    steps: [
      {
        id: 'wallet-inv-selector',
        selector: '[data-tour="wallet-invoice-selector"]',
        fallbackSelector: '[data-tour="wallet-faturas-section"]',
        kicker: 'Escolha a fatura',
        title: 'Cartão, fatura fechada ou aberta',
        summary:
          'Ao abrir a aba, a próxima fatura a pagar já vem selecionada. Troque de cartão ou alterne entre fechada e aberta pelos atalhos.',
        tip: 'Use o seletor de mês no topo para consultar faturas passadas ou parcelas futuras.',
      },
      {
        id: 'wallet-inv-detail',
        selector: '[data-tour="wallet-invoice-detail"]',
        optional: true,
        kicker: 'Detalhe e pagamento',
        title: 'Pague total ou parcial sem contar duas vezes',
        summary:
          'Veja compras à vista, parcelas e pagamentos do ciclo. O botão "Pagar fatura" já traz o valor em aberto e aceita pagamento parcial.',
        tip: 'O pagamento sai da conta sem duplicar a despesa nos relatórios, porque cada compra já foi contabilizada.',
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
        title: 'Dívidas fora dos seus cartões',
        summary:
          'Use esta aba para empréstimos, compras no cartão de outra pessoa ou parcelas antigas. O total soma tudo o que ainda falta pagar.',
        tip: 'Ao cadastrar uma dívida já começada, informe quantas parcelas foram pagas antes para não descontar o valor de novo do saldo.',
      },
      {
        id: 'debt-list',
        selector: '[data-tour="debt-list"]',
        kicker: 'Acompanhamento',
        title: 'Em aberto e quitadas',
        summary:
          'Alterne entre os dois filtros para ver os próximos vencimentos ou consultar o histórico de quitações.',
        tip: 'Abra "Ver cronograma" para conferir cada parcela ou "Histórico de quitações" para estornar um pagamento se precisar.',
      },
      {
        id: 'debt-payment',
        selector: '[data-tour="debt-payment"]',
        optional: true,
        kicker: 'Quitação',
        title: 'Pague várias parcelas de uma vez',
        summary:
          'Marque as parcelas e confira o total e o efeito no saldo antes de confirmar.',
        tip: 'Para excluir um compromisso que já teve pagamento, estorne o pagamento primeiro no histórico.',
      },
    ],
  },

  'transactions-lancamentos': {
    id: 'transactions-lancamentos',
    screenName: 'Extrato · Lançamentos',
    subtitle: 'Pesquise, filtre, dê baixa e edite as movimentações do mês.',
    nextTab: {
      label: 'Próxima aba: Recorrências',
      to: '/lancamentos?tab=recorrencias',
    },
    steps: [
      {
        id: 'tx-tabs',
        selector: '[data-tour="tx-tabs"]',
        kicker: 'Navegação',
        title: 'Extrato e Recorrências',
        summary:
          'Lançamentos mostra tudo o que aconteceu no mês. Recorrências guarda as regras de contas fixas e assinaturas.',
        tip: 'Use o seletor de mês para voltar no tempo ou ver lançamentos futuros já agendados.',
      },
      {
        id: 'tx-filters',
        selector: '[data-tour="tx-filters"]',
        kicker: 'Busca e filtros',
        title: 'Encontre qualquer lançamento',
        summary:
          'Busque por descrição, categoria, conta ou cartão e combine filtros como Despesas, Receitas, Parceladas e Pendentes.',
        tip: '"Pendentes" mostra o que ainda falta pagar ou receber no mês.',
        tryIt: 'Clique em um filtro para ver o resultado na hora.',
      },
      {
        id: 'tx-totals',
        selector: '[data-tour="tx-totals"]',
        kicker: 'Totais',
        title: 'Soma do que está filtrado',
        summary:
          'Receitas, Despesas e Balanço seguem o filtro atual e ignoram transferências e pagamentos de fatura.',
        tip: 'Digite "Mercado" na busca para saber quanto você gastou com isso no mês.',
      },
      {
        id: 'tx-table',
        selector: '[data-tour="tx-table"]',
        kicker: 'Ações rápidas',
        title: 'Dê baixa e edite',
        summary:
          'Clique no selo "Pago / Pendente" para trocar o status. Se mudar a data ou o cartão de uma compra à vista, a fatura é recalculada.',
        tip: 'Em compras parceladas, você escolhe apagar só uma parcela ou o parcelamento inteiro.',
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
        title: 'Contas fixas que se repetem sempre',
        summary:
          'Use Recorrências para valores contínuos (salário, aluguel, internet, streaming). Para compras com número fixo de parcelas, lance pelo botão "+" como parcelada.',
        tip: 'O Aurum gera os lançamentos ao abrir o painel ou o extrato. Para conferir ou antecipar um mês, use "Sincronizar".',
      },
      {
        id: 'tx-rec-body',
        selector: '[data-tour="tx-recurring-body"]',
        kicker: 'Suas regras',
        title: 'Pause, edite ou remova sem perder histórico',
        summary:
          'Cada regra mostra frequência, valor e conta ou cartão. Mudar ou remover uma regra não apaga lançamentos antigos.',
        tip: 'Se você apagar um lançamento de um mês específico, o Aurum respeita e não o recria.',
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
        title: 'Três visões do orçamento',
        summary:
          '6 Baldes divide a renda em percentuais. Tetos define o limite de cada categoria. Categorias organiza a estrutura de despesas e receitas.',
        tip: 'Tudo responde ao seletor de mês, então dá para comparar a evolução mês a mês.',
      },
      {
        id: 'auvp-kpis',
        selector: '[data-tour="auvp-kpis"]',
        kicker: 'Renda-base',
        title: 'De onde vem a base de cálculo',
        summary:
          'A renda-base usa o que você já recebeu no mês, as receitas recorrentes previstas ou o mês anterior. O selo indica qual foi usada.',
        tip: 'Clique em "Ajustar" para fixar uma renda-base manualmente.',
      },
      {
        id: 'auvp-buckets',
        selector: '[data-tour="auvp-buckets"]',
        kicker: 'Os 6 Baldes',
        title: 'Cada gasto cai no balde da sua categoria',
        summary:
          'Transferências para contas de Investimento entram em Liberdade Financeira. Aportes em caixinhas entram em Metas.',
        tip: 'Se aparecer o aviso de "lançamentos sem balde", clique em "Classificar categorias" para manter os percentuais precisos.',
      },
    ],
  },

  'budget-orcamento': {
    id: 'budget-orcamento',
    screenName: 'Orçamento · Tetos',
    subtitle: 'Defina um limite mensal para cada categoria.',
    nextTab: {
      label: 'Próxima aba: Categorias',
      to: '/orcamento?tab=categorias',
    },
    steps: [
      {
        id: 'budget-caps-kpis',
        selector: '[data-tour="budget-caps-kpis"]',
        kicker: 'Visão consolidada',
        title: 'Limites em reais por categoria',
        summary:
          'Enquanto os 6 Baldes dividem sua renda em percentuais, os Tetos definem um limite exato em reais para gastos específicos (como Mercado ou Delivery).',
        tip: 'Gastos de subcategorias entram automaticamente no teto da categoria pai.',
      },
      {
        id: 'budget-caps-list',
        selector: '[data-tour="budget-caps-list"]',
        kicker: 'Controle visual',
        title: 'Barras que mudam de cor',
        summary:
          'Verde até 75% do teto, amarelo até 95% e vermelho a partir de 100%.',
        tip: 'No início do mês, use "Copiar mês anterior" para repetir todos os tetos de uma vez.',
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
        title: 'Categorias, subcategorias e baldes',
        summary:
          'Alterne entre Despesas e Receitas, crie subcategorias e escolha cor, ícone e o balde de cada despesa.',
        tip: 'Ao criar uma subcategoria, você pode deixá-la herdar o balde da categoria pai para economizar trabalho.',
      },
    ],
  },

  goals: {
    id: 'goals',
    screenName: 'Metas & Reserva',
    subtitle: 'Proteja seu custo de vida e acompanhe o progresso das suas metas.',
    steps: [
      {
        id: 'goals-emergency',
        selector: '[data-tour="goals-emergency"]',
        kicker: 'Segurança',
        title: 'Reserva de emergência',
        summary:
          'Mostra por quantos meses do seu custo de vida a reserva dá conta, somando as contas e metas que você escolher.',
        tip: 'Clique em "Configurar" para definir a meta em meses (por exemplo, 6 ou 12) e a base de custo mensal.',
      },
      {
        id: 'goals-kpis',
        selector: '[data-tour="goals-kpis"]',
        kicker: 'Progresso geral',
        title: 'Quanto você já guardou',
        summary:
          'Reúne o valor guardado em todas as metas, o objetivo somado e quantas metas estão ativas.',
        tip: 'Aportes em metas entram automaticamente no balde "Metas" da divisão da renda.',
      },
      {
        id: 'goals-grid',
        selector: '[data-tour="goals-grid"]',
        kicker: 'Suas metas',
        title: 'Aportes e resgates',
        summary:
          'Ao guardar dinheiro em uma meta, você decide se quer só acompanhar o valor aqui (sem mexer no saldo) ou também transferir de verdade entre suas contas.',
        tip: 'A cada aporte ou resgate, o percentual concluído e o histórico são atualizados na hora.',
      },
    ],
  },

  'settings-importar': {
    id: 'settings-importar',
    screenName: 'Ferramentas · Importar',
    subtitle: 'Traga extratos CSV ou OFX do seu banco sem duplicar lançamentos.',
    nextTab: {
      label: 'Próxima aba: Backup & Exportação',
      to: '/ferramentas?tab=backup',
    },
    steps: [
      {
        id: 'settings-tabs',
        selector: '[data-tour="settings-tabs"]',
        kicker: 'Navegação',
        title: 'Cinco abas de ferramentas',
        summary:
          'Importar, Backup, Conta & Família, Alertas e MCP & Agentes: tudo para entrada e saída de dados, avisos e acessos.',
        tip: 'Ctrl+K abre a paleta de comandos e leva direto a qualquer aba.',
      },
      {
        id: 'settings-import-card',
        selector: '[data-tour="settings-import-card"]',
        kicker: 'Importação segura',
        title: 'Revise seu extrato antes de salvar',
        summary:
          'Baixe o extrato CSV ou OFX no app do seu banco, escolha a conta ou o cartão de destino e confira a prévia com detecção automática de duplicatas.',
        tip: 'Confirme sempre a conta de destino antes de salvar. Linhas já existentes vêm desmarcadas para não repetir lançamentos.',
      },
      {
        id: 'settings-import-history',
        selector: '[data-tour="settings-import-history"]',
        optional: true,
        kicker: 'Rede de segurança',
        title: 'Desfaça uma importação inteira',
        summary:
          'Cada arquivo importado fica registrado com a quantidade de itens importados e de duplicatas ignoradas.',
        tip: 'Importou na conta errada? Use "Desfazer lote" e tudo volta como estava.',
      },
    ],
  },

  'settings-backup': {
    id: 'settings-backup',
    screenName: 'Ferramentas · Backup',
    subtitle: 'Proteja seus dados com backups automáticos, exportação e restauração.',
    nextTab: {
      label: 'Próxima aba: Conta & Família',
      to: '/ferramentas?tab=usuarios',
    },
    steps: [
      {
        id: 'settings-backup-auto',
        selector: '[data-tour="settings-backup-auto"]',
        kicker: 'Proteção automática',
        title: 'Snapshots periódicos no disco',
        summary:
          'Ative o backup automático para o Aurum gerar cópias consistentes do banco e manter apenas as mais recentes conforme a retenção definida.',
        tip: 'Use "Gerar snapshot agora" antes de fazer grandes importações ou mudanças.',
      },
      {
        id: 'settings-backup-grid',
        selector: '[data-tour="settings-backup-grid"]',
        kicker: 'Seus dados são seus',
        title: 'Quando usar .db, .json ou .csv',
        summary:
          'Use .db para cópia total e restauração no servidor, .json para restaurar dados pela própria tela ou .csv para abrir no Excel e LibreOffice.',
        tip: 'Guarde periodicamente uma cópia do arquivo .db fora deste computador.',
      },
      {
        id: 'settings-backup-restore',
        selector: '[data-tour="settings-backup-restore"]',
        optional: true,
        kicker: 'Recuperação',
        title: 'Restaurar um backup .json',
        summary:
          'Apenas administradores veem este bloco. Ao enviar um .json, você confere a contagem de itens antes de substituir os dados financeiros atuais.',
        tip: 'Usuários e senhas atuais são mantidos. Baixe um backup antes de confirmar.',
      },
      {
        id: 'settings-backup-reset',
        selector: '[data-tour="settings-backup-reset"]',
        optional: true,
        kicker: 'Zona de perigo',
        title: 'Limpar dados financeiros (Reset)',
        summary:
          'Apaga contas, cartões, lançamentos, dívidas, orçamentos e metas para recomeçar do zero, mantendo seu usuário e as categorias padrão.',
        tip: 'Antes de apagar, o Aurum salva automaticamente um snapshot .db de segurança.',
      },
    ],
  },

  'settings-usuarios': {
    id: 'settings-usuarios',
    screenName: 'Ferramentas · Conta & Família',
    subtitle: 'Gerencie sua senha e o acesso compartilhado da família.',
    nextTab: {
      label: 'Próxima aba: Alertas',
      to: '/ferramentas?tab=alertas',
    },
    steps: [
      {
        id: 'settings-users-grid',
        selector: '[data-tour="settings-users-grid"]',
        kicker: 'Acesso e segurança',
        title: 'Senha pessoal e perfis da família',
        summary:
          'Qualquer pessoa pode alterar a própria senha aqui. Administradores também adicionam ou removem membros que compartilham o mesmo livro financeiro.',
        tip: 'Membros acompanham e lançam dados; ações críticas (backup .db, canais de alerta e reset) ficam restritas a administradores.',
      },
    ],
  },

  'settings-alertas': {
    id: 'settings-alertas',
    screenName: 'Ferramentas · Alertas',
    subtitle: 'Receba avisos antes de faturas e contas vencerem.',
    nextTab: {
      label: 'Próxima aba: MCP & Agentes',
      to: '/ferramentas?tab=mcp',
    },
    steps: [
      {
        id: 'settings-alerts-rules',
        selector: '[data-tour="settings-alerts-rules"]',
        kicker: 'Regras',
        title: 'O que e com quanta antecedência avisar',
        summary:
          'Ative o monitoramento e escolha a janela de antecedência e os tipos de aviso: faturas, contas fixas e compromissos.',
        tip: 'Os avisos aparecem no sino do topo da tela, mesmo sem nenhum canal externo configurado.',
      },
      {
        id: 'settings-alerts-channels',
        selector: '[data-tour="settings-alerts-channels"]',
        optional: true,
        kicker: 'Canais externos',
        title: 'Telegram, Discord e Webhook',
        summary:
          'Opcional: envie os mesmos avisos para fora do aplicativo. Só administradores podem configurar canais ou disparar testes.',
        tip: 'As credenciais ficam apenas no banco local e não entram nos backups JSON.',
      },
      {
        id: 'settings-alerts-preview',
        selector: '[data-tour="settings-alerts-preview"]',
        kicker: 'Conferência ao vivo',
        title: 'Prévia do que será avisado',
        summary:
          'Mostra exatamente quais faturas, contas fixas e dívidas entram na janela de dias atual antes mesmo de ativar canais externos.',
        tip: 'Ajuste os dias de antecedência acima e salve para atualizar esta lista.',
      },
    ],
  },

  'settings-mcp': {
    id: 'settings-mcp',
    screenName: 'Ferramentas · MCP & Agentes',
    subtitle: 'Conecte assistentes de IA ao Aurum com permissões controladas.',
    steps: [
      {
        id: 'settings-mcp-endpoint',
        selector: '[data-tour="settings-mcp-endpoint"]',
        fallbackSelector: '[data-tour="settings-mcp-panel"]',
        kicker: 'Conexão',
        title: 'Endereço e exemplos prontos',
        summary:
          'Veja se o servidor para assistentes de IA está ativo, copie o endereço de conexão e escolha o exemplo pronto para o seu aplicativo.',
        tip: 'Esta integração é opcional e funciona na sua rede local sem expor seus dados publicamente.',
      },
      {
        id: 'settings-mcp-tokens',
        selector: '[data-tour="settings-mcp-tokens"]',
        optional: true,
        kicker: 'Chaves e permissões',
        title: 'Tokens com acesso mínimo',
        summary:
          'Crie uma chave apenas com o necessário. "Somente leitura" deixa o assistente responder perguntas sem alterar seus lançamentos.',
        tip: 'Ao lado você acompanha o último uso e revoga qualquer chave ou conexão OAuth na hora.',
      },
      {
        id: 'settings-mcp-audit',
        selector: '[data-tour="settings-mcp-audit"]',
        optional: true,
        kicker: 'Transparência',
        title: 'Registro das últimas 30 ações',
        summary:
          'Toda consulta, alteração ou tentativa bloqueada feita por um assistente aparece neste histórico para você conferir.',
        tip: 'Revise o registro se notar qualquer mudança inesperada ou ao testar um novo agente.',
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
    if (tab === 'alertas') return SCREEN_TOURS['settings-alertas'];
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
