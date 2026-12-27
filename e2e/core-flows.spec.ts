import { expect, test, type Page } from '@playwright/test';

const ADMIN_NAME = 'Maria Teste';
const ADMIN_EMAIL = 'maria@aurum.local';
const ADMIN_PASS = 'SenhaForte123!';

async function loginAsAdmin(page: Page) {
  await page.goto('/login');
  await expect(
    page.getByRole('heading', { name: 'Acesse suas Finanças' })
  ).toBeVisible();
  await page.getByLabel('E-mail').fill(ADMIN_EMAIL);
  await page.getByLabel('Senha').fill(ADMIN_PASS);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('heading', { name: 'Visão Geral' })).toBeVisible();
}

async function clickSubTab(page: Page, name: string) {
  await page
    .getByRole('navigation', { name: 'Tabs' })
    .getByRole('button', { name })
    .click();
}

test.describe.serial('Aurum Finanças — Fluxos principais de interface (E2E)', () => {
  test('1. Configuração inicial, logout e login com validação de credenciais', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(
      page.getByRole('heading', { name: 'Configuração Inicial' })
    ).toBeVisible();

    await page.getByLabel('Seu nome').fill(ADMIN_NAME);
    await page.getByLabel('E-mail de acesso').fill(ADMIN_EMAIL);
    await page.getByLabel(/^Senha\b/).fill(ADMIN_PASS);
    await page.getByLabel(/^Confirmar senha\b/).fill(ADMIN_PASS);
    await page.getByRole('button', { name: 'Continuar' }).click();

    await expect(
      page.getByRole('heading', { name: 'Adicione sua primeira conta' })
    ).toBeVisible();
    await page.getByLabel('Nome da conta').fill('Conta Principal');
    await page.locator('#setup-account-balance').fill('5000,00');
    await page.getByRole('button', { name: 'Criar conta e começar' }).click();

    await expect(page.getByRole('heading', { name: 'Visão Geral' })).toBeVisible();
    await expect(page.getByText('R$ 5.000,00').first()).toBeVisible();

    // Logout pela barra lateral
    await page.getByRole('button', { name: 'Sair' }).click();
    await expect(
      page.getByRole('heading', { name: 'Acesse suas Finanças' })
    ).toBeVisible();

    // Tentativa com senha inválida exibe erro
    await page.getByLabel('E-mail').fill(ADMIN_EMAIL);
    await page.getByLabel('Senha').fill('SenhaErrada999');
    await page.getByRole('button', { name: 'Entrar' }).click();
    await expect(page.getByText('Não foi possível entrar')).toBeVisible();

    // Login válido entra no Dashboard
    await page.getByLabel('Senha').fill(ADMIN_PASS);
    await page.getByRole('button', { name: 'Entrar' }).click();
    await expect(page.getByRole('heading', { name: 'Visão Geral' })).toBeVisible();
    await expect(page.getByText('R$ 5.000,00').first()).toBeVisible();
  });

  test('2. Lançamento rápido atualiza saldo no Dashboard e aparece no Extrato', async ({
    page,
  }) => {
    await loginAsAdmin(page);

    // Abre Lançamento Rápido pelo botão flutuante (+)
    await page.getByRole('button', { name: /Novo lançamento rápido/i }).click();
    await expect(
      page.getByRole('heading', { name: 'Lançamento Rápido' })
    ).toBeVisible();

    await page.locator('#qa-amount').fill('150,00');
    await page.locator('#qa-desc').fill('Supermercado E2E');
    await page.getByRole('button', { name: 'Salvar lançamento' }).click();

    await expect(page.getByText('Lançamento salvo.').first()).toBeVisible();
    await expect(page.locator('table').getByText('Supermercado E2E')).toBeVisible();
    await expect(page.getByText('R$ 4.850,00').first()).toBeVisible();

    // Confirma o lançamento também na tela de Extrato (/lancamentos)
    await page.getByRole('link', { name: 'Extrato' }).click();
    await expect(page.locator('table').getByText('Supermercado E2E')).toBeVisible();
  });

  test('3. Cartão de crédito, compra no cartão e pagamento de fatura sem duplicidade', async ({
    page,
  }) => {
    await loginAsAdmin(page);

    // Cadastra cartão de crédito em Carteira -> Cartões
    await page.getByRole('link', { name: 'Carteira' }).click();
    await clickSubTab(page, 'Cartões');
    await page.getByRole('button', { name: /Novo cartão/i }).click();

    await page.locator('#card-name').fill('Cartão Aurum E2E');
    await page.locator('#card-limit').fill('3000,00');
    await page.locator('#card-closing').fill('25');
    await page.locator('#card-due').fill('5');
    await page.getByRole('button', { name: 'Salvar cartão' }).click();

    await expect(page.getByText('Cartão cadastrado com sucesso.').first()).toBeVisible();
    await expect(page.getByText('Cartão Aurum E2E').first()).toBeVisible();

    // Registra despesa no cartão via Lançamento Rápido
    await page.getByRole('button', { name: /Novo lançamento rápido/i }).click();
    await expect(
      page.getByRole('heading', { name: 'Lançamento Rápido' })
    ).toBeVisible();

    await page.getByRole('radio', { name: 'Cartão de Crédito' }).click();
    await page.locator('#qa-amount').fill('400,00');
    await page.locator('#qa-desc').fill('Compra Cartão E2E');
    await page.getByRole('button', { name: 'Salvar lançamento' }).click();
    await expect(page.getByText(/Lançamento salvo/i).first()).toBeVisible();

    // Abre a aba Faturas e paga a fatura aberta
    await clickSubTab(page, 'Faturas');
    await expect(page.locator('table').getByText('Compra Cartão E2E')).toBeVisible();

    const payInvoiceBtn = page.getByRole('button', { name: /Pagar fatura/i });
    await expect(payInvoiceBtn).toBeVisible();
    await payInvoiceBtn.click();

    await expect(
      page.getByRole('heading', { name: /Pagar Fatura — Cartão Aurum E2E/i })
    ).toBeVisible();
    await page.getByRole('button', { name: 'Confirmar pagamento' }).click();

    await expect(
      page
        .getByText('Pagamento da fatura registrado sem duplicidade de despesa.')
        .first()
    ).toBeVisible();
    await expect(page.getByText('Paga', { exact: true }).first()).toBeVisible();

    // Saldo consolidado abatido exatamente em R$ 400,00 (4.850 -> 4.450)
    await expect(page.getByText('R$ 4.450,00').first()).toBeVisible();
  });

  test('4. Quitação de obrigação (Dívidas e compromissos) atualiza saldo e cronograma', async ({
    page,
  }) => {
    await loginAsAdmin(page);

    await page.getByRole('link', { name: 'Carteira' }).click();
    await clickSubTab(page, 'Dívidas');
    await expect(
      page.getByRole('heading', { name: 'Dívidas e compromissos' })
    ).toBeVisible();

    // Cria compromisso em 2x de R$ 300,00 (total R$ 600,00)
    await page.getByRole('button', { name: 'Novo compromisso' }).click();
    const createDialog = page.getByRole('dialog', { name: 'Novo compromisso' });
    await expect(createDialog).toBeVisible();

    await createDialog.getByLabel('Descrição').fill('Notebook Parcelado Ana');
    await createDialog.getByLabel('Quem recebe o pagamento').fill('Ana');
    await createDialog.getByLabel(/Origem/i).fill('Cartão da Ana');
    await createDialog.locator('#obligation-total').fill('600,00');
    await createDialog.getByLabel('Número original de parcelas').fill('2');
    await createDialog.getByRole('button', { name: 'Salvar compromisso' }).click();

    await expect(
      page.getByRole('heading', { name: 'Notebook Parcelado Ana' })
    ).toBeVisible();
    await expect(page.getByText('R$ 600,00 em aberto')).toBeVisible();

    // Quita a 1ª parcela (R$ 300,00) registrando saída da Conta Principal
    await page.getByRole('button', { name: 'Quitar parcelas' }).click();
    const payDialog = page.getByRole('dialog', { name: 'Escolher parcelas' });
    await expect(payDialog).toBeVisible();

    await payDialog.getByRole('checkbox', { name: /Parcela 1\/2/i }).check();
    await payDialog.getByRole('button', { name: 'Continuar' }).click();

    const confirmDialog = page.getByRole('dialog', {
      name: 'Confirmar quitação',
    });
    await expect(confirmDialog).toBeVisible();
    await confirmDialog
      .getByLabel(/Como o pagamento aparece no Aurum/i)
      .selectOption('new');
    await confirmDialog
      .getByLabel('Conta de saída')
      .selectOption({ label: 'Conta Principal' });
    await confirmDialog
      .getByRole('button', { name: 'Quitar parcelas' })
      .click();

    // Obrigação passa de R$ 600,00 para R$ 300,00 em aberto
    await expect(page.getByText('R$ 300,00 em aberto')).toBeVisible();

    // Verifica que o saldo da Conta Principal caiu de R$ 4.450,00 para R$ 4.150,00
    await clickSubTab(page, 'Contas');
    await expect(page.getByText('R$ 4.150,00').first()).toBeVisible();
  });

  test('5. Code splitting sob demanda e diagnóstico completo no AppErrorBoundary', async ({
    page,
    context,
  }) => {
    const requestedChunks = new Set<string>();
    page.on('request', (req) => {
      const pathname = new URL(req.url()).pathname;
      if (pathname.startsWith('/assets/') && pathname.endsWith('.js')) {
        requestedChunks.add(pathname);
      }
    });

    await loginAsAdmin(page);

    // Na abertura inicial do Dashboard, gráficos Recharts, painel MCP e Alertas NÃO devem ser baixados
    expect(
      Array.from(requestedChunks).some(
        (p) =>
          /\/DashboardAnalyticsCharts-.*\.js$/.test(p) ||
          /\/PieChart-.*\.js$/.test(p)
      )
    ).toBe(false);
    expect(
      Array.from(requestedChunks).some((p) =>
        /\/McpSettingsPanel-.*\.js$/.test(p)
      )
    ).toBe(false);
    expect(
      Array.from(requestedChunks).some((p) =>
        /\/DueAlertsSettingsPanel-.*\.js$/.test(p)
      )
    ).toBe(false);

    // Ao expandir "Análises e Histórico (6 meses)", o chunk de gráficos (Recharts) é carregado sob demanda
    await page.getByRole('button', { name: /Análises e Histórico/i }).click();
    await expect(page.getByText('Receitas vs. Despesas')).toBeVisible();
    expect(
      Array.from(requestedChunks).some((p) =>
        /\/DashboardAnalyticsCharts-.*\.js$/.test(p)
      )
    ).toBe(true);
    expect(
      Array.from(requestedChunks).some((p) => /\/PieChart-.*\.js$/.test(p))
    ).toBe(true);

    // Ao abrir /ferramentas?tab=mcp, o painel MCP é carregado sob demanda
    await page.goto('/ferramentas?tab=mcp');
    await expect(page.getByText(/MCP|Agentes/i).first()).toBeVisible();
    expect(
      Array.from(requestedChunks).some((p) =>
        /\/McpSettingsPanel-.*\.js$/.test(p)
      )
    ).toBe(true);

    // Simula falha de carregamento do chunk de Metas para validar AppErrorBoundary
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });

    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.route('**/assets/GoalsPage-*.js', (route) =>
      route.abort('failed')
    );

    await page.getByRole('link', { name: 'Metas' }).click();

    const alertRegion = page.getByRole('alert');
    await expect(
      alertRegion.getByRole('heading', {
        name: 'Algo inesperado aconteceu ao renderizar esta tela.',
      })
    ).toBeVisible();

    // Verifica que o erro foi registrado no console e no sessionStorage
    expect(
      consoleErrors.some((entry) => entry.includes('[Aurum][ErrorBoundary]'))
    ).toBe(true);
    const storedErrors = await page.evaluate(() => {
      const raw = window.sessionStorage.getItem('aurum_ui_error_log_v1');
      return raw ? JSON.parse(raw) : [];
    });
    expect(Array.isArray(storedErrors)).toBe(true);
    expect(storedErrors.length).toBeGreaterThan(0);
    expect(storedErrors[0].route).toBe('/metas');

    // Expande os detalhes técnicos e testa a cópia do relatório
    await alertRegion.getByText('Ver detalhes técnicos').click();
    await expect(
      alertRegion.getByText('Aurum Finanças — Relatório de Erro de Interface')
    ).toBeVisible();

    await alertRegion
      .getByRole('button', { name: 'Copiar detalhes técnicos' })
      .click();
    await expect(
      alertRegion.getByRole('button', { name: 'Detalhes copiados' })
    ).toBeVisible();

    const clipboardText = await page.evaluate(() =>
      navigator.clipboard.readText()
    );
    expect(clipboardText).toContain('Aurum Finanças — Relatório de Erro de Interface');
    expect(clipboardText).toContain('Rota: /metas');

    // Remove o bloqueio de rede e confirma recuperação voltando para /
    await page.unroute('**/assets/GoalsPage-*.js');
    await alertRegion.getByRole('button', { name: 'Voltar para o início' }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { name: 'Visão Geral' })).toBeVisible();
  });

  test('6. Alertas de vencimento proativos (lembrete interno e configuração)', async ({
    page,
  }) => {
    await loginAsAdmin(page);

    // Abre o sino de alertas na barra superior e navega para configurações
    await page.getByRole('button', { name: /Alertas de vencimento/i }).click();
    const alertsDialog = page.getByRole('dialog', {
      name: 'Alertas de Vencimento',
    });
    await expect(alertsDialog).toBeVisible();
    await alertsDialog.getByRole('button', { name: 'Configurar alertas' }).click();

    await expect(
      page.getByRole('heading', { name: 'Alertas de Vencimento Proativos' })
    ).toBeVisible();

    // Ajusta antecedência para 30 dias para capturar a 2ª parcela do compromisso (daqui a ~1 mês)
    await page.locator('#alerts-days-ahead').fill('30');
    await page
      .getByRole('button', { name: 'Salvar configurações de alertas' })
      .click();
    await expect(
      page.getByText('Configurações de alertas salvas com sucesso.').first()
    ).toBeVisible();
    await expect(page.getByText(/Prévia da Janela Atual \(30 dias\)/i)).toBeVisible();

    // Confirma Backup Automático (snapshot via VACUUM INTO) e versão em execução na aba Backup
    await clickSubTab(page, 'Backup & Exportação');
    await expect(
      page.getByText('Backup Automático Integrado (SQLite VACUUM INTO)')
    ).toBeVisible();
    await expect(page.getByText(/Versão em execução: v/i)).toBeVisible();

    await page.getByRole('button', { name: /Gerar snapshot agora/i }).click();
    await expect(page.getByText(/Snapshot aurum-auto-.* gerado/i).first()).toBeVisible();
    await expect(page.getByText(/Backup em dia/i).first()).toBeVisible();
  });

  test('7. Exclusão de compromisso após estorno e Reset completo com snapshot de segurança', async ({
    page,
  }) => {
    await loginAsAdmin(page);

    // Vai para Carteira -> Dívidas: compromisso com pagamento ativo tem Excluir bloqueado
    await page.getByRole('link', { name: 'Carteira' }).click();
    await clickSubTab(page, 'Dívidas');
    await expect(
      page.getByRole('heading', { name: 'Notebook Parcelado Ana' })
    ).toBeVisible();

    const deleteObligationBtn = page.getByRole('button', {
      name: 'Excluir compromisso Notebook Parcelado Ana',
    });
    await expect(deleteObligationBtn).toBeDisabled();

    // Estorna o pagamento ativo no histórico
    await page.getByText('Histórico de quitações').click();
    await page.getByRole('button', { name: 'Estornar' }).click();
    const confirmReverse = page.getByRole('alertdialog', {
      name: 'Estornar pagamento?',
    });
    await expect(confirmReverse).toBeVisible();
    await confirmReverse.getByRole('button', { name: 'Estornar' }).click();

    // Agora Excluir fica habilitado e remove o compromisso
    await expect(deleteObligationBtn).toBeEnabled();
    await deleteObligationBtn.click();
    const confirmDelete = page.getByRole('alertdialog', {
      name: /Excluir compromisso "Notebook Parcelado Ana"\?/i,
    });
    await expect(confirmDelete).toBeVisible();
    await confirmDelete
      .getByRole('button', { name: 'Excluir compromisso' })
      .click();

    await expect(page.getByText('Compromisso excluído.').first()).toBeVisible();
    await expect(page.getByText('Nenhum compromisso em aberto.')).toBeVisible();

    // Executa Reset completo na aba Backup & Exportação
    await page.goto('/ferramentas?tab=backup');
    await page
      .getByRole('button', { name: /Limpar dados financeiros/i })
      .click();

    const resetDialog = page.getByRole('dialog', {
      name: 'Limpar dados financeiros (Reset)',
    });
    await expect(resetDialog).toBeVisible();

    // Senha errada bloqueia limpeza
    await resetDialog.locator('#reset-confirmation').fill('LIMPAR DADOS');
    await resetDialog.locator('#reset-password').fill('SenhaErrada!');
    await resetDialog
      .getByRole('button', { name: 'Confirmar limpeza total' })
      .click();
    await expect(resetDialog.getByText('Senha incorreta.')).toBeVisible();

    // Senha correta gera snapshot de segurança e limpa os dados financeiros
    await resetDialog.locator('#reset-password').fill(ADMIN_PASS);
    await resetDialog
      .getByRole('button', { name: 'Confirmar limpeza total' })
      .click();

    await expect(
      page.getByText(/Dados financeiros limpos\. Snapshot de segurança salvo/i).first()
    ).toBeVisible();

    // Volta ao Dashboard: usuário continua logado, contas zeradas e pronto para recomeçar
    await page.getByRole('link', { name: 'Home' }).click();
    await expect(page.getByRole('heading', { name: 'Visão Geral' })).toBeVisible();
    await expect(
      page.getByRole('heading', {
        name: 'Adicione sua primeira conta para começar',
      })
    ).toBeVisible();
  });

  test('8. Apresentação interativa (ScreenTour): ARIA, teclado, foco, nextTab e mobile', async ({
    page,
  }) => {
    await loginAsAdmin(page);

    const tourTrigger = page.getByRole('button', {
      name: /Apresentação interativa desta tela/i,
    });
    await tourTrigger.click();

    const tourDialog = page.getByRole('dialog', {
      name: /Apresentação interativa: Visão Geral/i,
    });
    await expect(tourDialog).toBeVisible();
    await expect(tourDialog.getByText('Passo 1 de')).toBeVisible();
    await expect(
      tourDialog.getByRole('navigation', { name: 'Etapas da apresentação' })
    ).toBeVisible();
    await expect(tourDialog.locator('[role="tablist"]')).toHaveCount(0);

    // Navega com teclado e fecha com Esc restaurando o foco no gatilho
    await page.keyboard.press('ArrowRight');
    await expect(tourDialog.getByText('Passo 2 de')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(tourDialog).toBeHidden();
    await expect(tourTrigger).toBeFocused();

    // Testa aba Ferramentas -> Backup (incluindo backup automático) e nextTab para Conta & Família
    await page.goto('/ferramentas?tab=backup');
    await page.keyboard.press('?');
    const backupDialog = page.getByRole('dialog', {
      name: /Apresentação interativa: Ferramentas · Backup/i,
    });
    await expect(backupDialog).toBeVisible();
    await expect(
      backupDialog.getByRole('heading', { name: 'Snapshots periódicos no disco' })
    ).toBeVisible();

    // Avança até a última etapa e valida botão de próxima aba
    while (await backupDialog.getByRole('button', { name: 'Próximo' }).isVisible()) {
      await backupDialog.getByRole('button', { name: 'Próximo' }).click();
    }
    await backupDialog.getByRole('button', { name: /Próxima aba: Conta & Família/i }).click();
    await expect(
      page.getByRole('dialog', {
        name: /Apresentação interativa: Ferramentas · Conta & Família/i,
      })
    ).toBeVisible();
    await page.keyboard.press('Escape');

    // Valida renderização mobile (bottom-sheet) sem estourar a viewport
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await page.getByRole('button', {
      name: /Apresentação interativa desta tela/i,
    }).click();
    const mobileDialog = page.getByRole('dialog', {
      name: /Apresentação interativa: Visão Geral/i,
    });
    await expect(mobileDialog).toBeVisible();
    const box = await mobileDialog.boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(844);
    }
  });
});
