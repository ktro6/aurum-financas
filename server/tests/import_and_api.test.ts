import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import {
  decodeOfxEntities,
  MAX_IMPORT_DESCRIPTION_LENGTH,
  parseCsvMatrix,
  parseOfxTransactions,
} from '../src/services/import.service.js';
import { formatBRL, parseBRLToCents } from '@shared/formatters.js';

describe('formatters e parsers CSV/OFX', () => {
  it('formata e converte valores monetários BRL em centavos inteiros com precisão', () => {
    expect(formatBRL(123456)).toBe('R$ 1.234,56');
    expect(formatBRL(-1050)).toBe('-R$ 10,50');
    expect(parseBRLToCents('R$ 1.234,56')).toBe(123456);
    expect(parseBRLToCents('-49,90')).toBe(-4990);
    expect(parseBRLToCents('10.50')).toBe(1050);
  });

  it('interpreta CSV com separador ponto e vírgula e aspas', () => {
    const csv = 'Data;Descrição;Valor\r\n15/11/2026;"Supermercado; Centro";-245,90\r\n16/11/2026;Salário;5000,00';
    const matrix = parseCsvMatrix(csv);
    expect(matrix).toHaveLength(3);
    expect(matrix[1]).toEqual(['15/11/2026', 'Supermercado; Centro', '-245,90']);
  });

  it('interpreta extrato OFX SGML padrão de bancos brasileiros', () => {
    const ofx = `
      <BANKTRANLIST>
        <STMTTRN>
          <TRNTYPE>DEBIT
          <DTPOSTED>20261110120000[-3:BRT]
          <TRNAMT>-89.90
          <FITID>TX-001
          <MEMO>Restaurante Sabor
        </STMTTRN>
        <STMTTRN>
          <TRNTYPE>CREDIT
          <DTPOSTED>20261105
          <TRNAMT>3500.00
          <FITID>TX-002
          <MEMO>PIX Recebido
        </STMTTRN>
      </BANKTRANLIST>
    `;
    const rows = parseOfxTransactions(ofx, 'acc-1');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      date: '2026-11-10',
      amountCents: 8990,
      type: 'expense',
      description: 'Restaurante Sabor',
    });
    expect(rows[1]).toMatchObject({
      date: '2026-11-05',
      amountCents: 350000,
      type: 'income',
    });
  });

  it('decodifica entidades XML/HTML em OFX sem dupla decodificação e trunca descrições > 200 chars', () => {
    expect(
      decodeOfxEntities('Caf&amp;eacute; &amp; P&#227;o &#xE7; &quot;OK&quot; &amp;lt;')
    ).toBe('Caf&eacute; & Pão ç "OK" &lt;');

    const longMemo = 'Compra muito longa '.repeat(20);
    const ofx = `
      <BANKTRANLIST>
        <STMTTRN>
          <TRNTYPE>DEBIT</TRNTYPE>
          <DTPOSTED>20261112</DTPOSTED>
          <TRNAMT>120.50</TRNAMT>
          <FITID>FIT-ENT-1</FITID>
          <NAME>P&#227;o &amp; Companhia</NAME>
          <MEMO>${longMemo}</MEMO>
        </STMTTRN>
        <STMTTRN>
          <TRNTYPE>CREDIT</TRNTYPE>
          <DTPOSTED>20261113</DTPOSTED>
          <TRNAMT>50.00</TRNAMT>
          <FITID>FIT-INV-2</FITID>
          <MEMO>Estorno Teste</MEMO>
        </STMTTRN>
      </BANKTRANLIST>
    `;

    const normal = parseOfxTransactions(ofx, 'acc-1', false);
    expect(normal).toHaveLength(2);
    expect(normal[0].description.startsWith('Pão & Companhia - Compra muito longa')).toBe(true);
    expect(normal[0].description.length).toBeLessThanOrEqual(MAX_IMPORT_DESCRIPTION_LENGTH);
    expect(normal[0].type).toBe('expense');
    expect(normal[1].type).toBe('income');

    // Com invertSign=true, valor positivo +50.00 vira despesa (comum em faturas OFX)
    const inverted = parseOfxTransactions(ofx, 'card-1', true);
    expect(inverted[0].type).toBe('expense');
    expect(inverted[1].type).toBe('expense');
  });
});

describe('Importação CSV/OFX — commit, duplicatas, rollback, cartão e validações', () => {
  it('executa fluxo completo de importação CSV e OFX: descrição longa, duplicatas, rollback, cartão e validações', async () => {
    const { app } = await buildApp(
      {
        port: 0,
        host: '127.0.0.1',
        databasePath: ':memory:',
        appSecret: 'test-secret-import-completo-vitest-123456',
        cookieSecure: 'false',
        sessionTtlDays: 7,
        nodeEnv: 'test',
      },
      { serveStatic: false, logger: false }
    );

    try {
      const setupRes = await app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        payload: {
          name: 'Admin Import',
          email: 'import@local.dev',
          password: 'senha-segura-123',
        },
      });
      expect(setupRes.statusCode).toBe(201);
      const setCookie = setupRes.headers['set-cookie'];
      const cookie = Array.isArray(setCookie)
        ? setCookie[0].split(';')[0]
        : String(setCookie).split(';')[0];

      const accRes = await app.inject({
        method: 'POST',
        url: '/api/accounts',
        headers: { cookie },
        payload: {
          name: 'Conta Import',
          type: 'checking',
          initialBalanceCents: 100000, // R$ 1.000,00
        },
      });
      const accId = accRes.json().account.id as string;

      const cardRes = await app.inject({
        method: 'POST',
        url: '/api/cards',
        headers: { cookie },
        payload: {
          name: 'Cartão Import',
          brand: 'visa',
          limitCents: 500000,
          closingDay: 20,
          dueDay: 28,
        },
      });
      const cardId = cardRes.json().card.id as string;

      const catsRes = await app.inject({
        method: 'GET',
        url: '/api/categories',
        headers: { cookie },
      });
      const cats = catsRes.json().categories as Array<{ id: string; type: string }>;
      const incomeCat = cats.find((c) => c.type === 'income')!;
      const expenseCat = cats.find((c) => c.type === 'expense')!;

      // 1. CSV com descrição > 200 chars, sufixo "D", linha inválida e duplicata dentro do próprio lote
      const longDesc = 'SUPERMERCADO CENTRAL ATACAREJO '.repeat(10); // > 300 chars
      const csvContent = [
        'Data;Descrição;Valor',
        `10/11/2026;${longDesc};-125,40`,
        '11/11/2026;Conta de Luz;80,00 D',
        '11/11/2026;Conta de Luz;80,00 D',
        '12/11/2026;Reembolso;200,00',
        'DATA_INVALIDA;Saldo Anterior;0,00',
      ].join('\r\n');

      const preview1 = await app.inject({
        method: 'POST',
        url: '/api/data/import/preview',
        headers: { cookie },
        payload: {
          format: 'csv',
          content: csvContent,
          targetAccountId: accId,
        },
      });
      expect(preview1.statusCode).toBe(200);
      const p1 = preview1.json();
      expect(p1.invalidRowCount).toBe(1);
      expect(p1.rows).toHaveLength(4);
      expect(p1.rows[0].description.length).toBeLessThanOrEqual(
        MAX_IMPORT_DESCRIPTION_LENGTH
      );
      expect(p1.rows[1].type).toBe('expense');
      expect(p1.rows[1].amountCents).toBe(8000);
      expect(p1.rows[1].isDuplicate).toBe(false);
      expect(p1.rows[2].isDuplicate).toBe(true); // duplicata intra-lote
      expect(p1.rows[3].type).toBe('income');

      // 2. Commit do CSV (inclusive com descrição truncada de 200 chars e duplicata marcada mas ignorada)
      const commit1 = await app.inject({
        method: 'POST',
        url: '/api/data/import/commit',
        headers: { cookie },
        payload: {
          filename: 'extrato-novembro.csv',
          format: 'csv',
          targetAccountId: accId,
          skipDuplicates: true,
          rows: p1.rows.map((r: { date: string; description: string; amountCents: number; type: 'income' | 'expense'; importHash: string }) => ({
            ...r,
            categoryId: r.type === 'expense' ? expenseCat.id : incomeCat.id,
            selected: true,
          })),
        },
      });
      expect(commit1.statusCode).toBe(201);
      expect(commit1.json()).toMatchObject({
        importedRows: 3,
        skippedDuplicates: 1,
      });
      const batchId1 = commit1.json().batchId as string;

      // Confere saldo atualizado: 100.000 - 12.540 - 8.000 + 20.000 = 99.460
      const accAfter1 = await app.inject({
        method: 'GET',
        url: '/api/accounts',
        headers: { cookie },
      });
      expect(
        accAfter1.json().accounts.find((a: { id: string }) => a.id === accId)
          .currentBalanceCents
      ).toBe(99460);

      // 3. Reenviar o mesmo CSV detecta todas as linhas como duplicadas
      const previewDup = await app.inject({
        method: 'POST',
        url: '/api/data/import/preview',
        headers: { cookie },
        payload: {
          format: 'csv',
          content: csvContent,
          targetAccountId: accId,
        },
      });
      expect(previewDup.statusCode).toBe(200);
      expect(
        previewDup.json().rows.every((r: { isDuplicate: boolean }) => r.isDuplicate)
      ).toBe(true);

      // 4. Rollback do lote remove lançamentos e restaura o saldo original (R$ 1.000,00)
      const delBatch = await app.inject({
        method: 'DELETE',
        url: `/api/data/imports/${batchId1}`,
        headers: { cookie },
      });
      expect(delBatch.statusCode).toBe(200);

      const accAfterRollback = await app.inject({
        method: 'GET',
        url: '/api/accounts',
        headers: { cookie },
      });
      expect(
        accAfterRollback.json().accounts.find((a: { id: string }) => a.id === accId)
          .currentBalanceCents
      ).toBe(100000);

      // 5. OFX com entidades XML, linha inválida, invertSign=true para cartão -> calcula billingMonth
      const ofxCard = `
        <OFX>
          <BANKTRANLIST>
            <STMTTRN>
              <TRNTYPE>OTHER</TRNTYPE>
              <DTPOSTED>20261125</DTPOSTED>
              <TRNAMT>310.00</TRNAMT>
              <FITID>CARD-OFX-1</FITID>
              <NAME>Caf&#233; &amp; Bistro</NAME>
            </STMTTRN>
            <STMTTRN>
              <TRNTYPE>OTHER</TRNTYPE>
              <DTPOSTED>INVALIDO</DTPOSTED>
              <TRNAMT>0.00</TRNAMT>
              <FITID>CARD-OFX-BAD</FITID>
              <NAME>Ignorar</NAME>
            </STMTTRN>
          </BANKTRANLIST>
        </OFX>
      `;

      const ofxPreview = await app.inject({
        method: 'POST',
        url: '/api/data/import/preview',
        headers: { cookie },
        payload: {
          format: 'ofx',
          content: ofxCard,
          targetCreditCardId: cardId,
          mapping: { invertSign: true },
        },
      });
      expect(ofxPreview.statusCode).toBe(200);
      expect(ofxPreview.json().invalidRowCount).toBe(1);
      expect(ofxPreview.json().rows).toHaveLength(1);
      expect(ofxPreview.json().rows[0]).toMatchObject({
        date: '2026-11-25',
        description: 'Café & Bistro',
        amountCents: 31000,
        type: 'expense',
        isDuplicate: false,
      });

      const ofxCommit = await app.inject({
        method: 'POST',
        url: '/api/data/import/commit',
        headers: { cookie },
        payload: {
          filename: 'fatura-novembro.ofx',
          format: 'ofx',
          targetCreditCardId: cardId,
          skipDuplicates: true,
          rows: [{ ...ofxPreview.json().rows[0], selected: true }],
        },
      });
      expect(ofxCommit.statusCode).toBe(201);
      expect(ofxCommit.json().importedRows).toBe(1);

      // Compra dia 25/11 em cartão que fecha dia 20 e vence dia 28 -> fatura 2026-12
      const txRes = await app.inject({
        method: 'GET',
        url: '/api/transactions?month=2026-12',
        headers: { cookie },
      });
      expect(
        txRes.json().transactions.some(
          (t: { description: string; billingMonth: string | null }) =>
            t.description === 'Café & Bistro' && t.billingMonth === '2026-12'
        )
      ).toBe(true);

      // 6. Validações: categoria de tipo incompatível (400) e conta arquivada (400)
      const mismatchCat = await app.inject({
        method: 'POST',
        url: '/api/data/import/commit',
        headers: { cookie },
        payload: {
          filename: 'cat-errada.csv',
          format: 'csv',
          targetAccountId: accId,
          skipDuplicates: true,
          rows: [
            {
              date: '2026-11-15',
              description: 'Gasto com categoria de receita',
              amountCents: 5000,
              type: 'expense',
              categoryId: incomeCat.id,
              importHash: 'hash-mismatch-cat-1',
              selected: true,
            },
          ],
        },
      });
      expect(mismatchCat.statusCode).toBe(400);

      await app.inject({
        method: 'PUT',
        url: `/api/accounts/${accId}`,
        headers: { cookie },
        payload: { archived: true },
      });
      const archivedCommit = await app.inject({
        method: 'POST',
        url: '/api/data/import/commit',
        headers: { cookie },
        payload: {
          filename: 'conta-arquivada.csv',
          format: 'csv',
          targetAccountId: accId,
          skipDuplicates: true,
          rows: [
            {
              date: '2026-11-16',
              description: 'Lançamento em conta arquivada',
              amountCents: 5000,
              type: 'expense',
              importHash: 'hash-archived-acc-1',
              selected: true,
            },
          ],
        },
      });
      expect(archivedCommit.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });
});

describe('API end-to-end (SQLite em memória + auth HttpOnly + domínio completo)', () => {
  it('executa fluxo completo: setup -> contas/cartão -> parcelamento 6x -> pagamento de fatura sem duplicidade -> dashboard -> backup', async () => {
    const { app } = await buildApp(
      {
        port: 0,
        host: '127.0.0.1',
        databasePath: ':memory:',
        appSecret: 'test-secret-super-seguro-para-vitest-1234',
        cookieSecure: 'false',
        sessionTtlDays: 7,
        nodeEnv: 'test',
      },
      { serveStatic: false, logger: false }
    );

    try {
      // 1. Primeiro acesso exige setup
      const st0 = await app.inject({ method: 'GET', url: '/api/auth/status' });
      expect(st0.statusCode).toBe(200);
      expect(st0.json()).toMatchObject({ needsSetup: true, authenticated: false });

      // 2. Setup cria admin e retorna cookie HttpOnly
      const setupRes = await app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        payload: {
          name: 'Admin Teste',
          email: 'admin@local.dev',
          password: 'senha-segura-123',
        },
      });
      expect(setupRes.statusCode).toBe(201);
      const setCookie = setupRes.headers['set-cookie'];
      const cookieHeader = Array.isArray(setCookie)
        ? setCookie[0].split(';')[0]
        : String(setCookie).split(';')[0];
      expect(cookieHeader).toContain('aurum_session=');

      // 3. Seed automático de categorias pt-BR
      const catRes = await app.inject({
        method: 'GET',
        url: '/api/categories',
        headers: { cookie: cookieHeader },
      });
      expect(catRes.json().categories.length).toBeGreaterThan(15);

      // 4. Criar 2 contas e 1 cartão
      const acc1Res = await app.inject({
        method: 'POST',
        url: '/api/accounts',
        headers: { cookie: cookieHeader },
        payload: {
          name: 'Conta Corrente',
          type: 'checking',
          initialBalanceCents: 500000, // R$ 5.000,00
        },
      });
      const acc1Id = acc1Res.json().account.id;

      const acc2Res = await app.inject({
        method: 'POST',
        url: '/api/accounts',
        headers: { cookie: cookieHeader },
        payload: {
          name: 'Poupança',
          type: 'savings',
          initialBalanceCents: 100000, // R$ 1.000,00
        },
      });
      const acc2Id = acc2Res.json().account.id;

      const cardRes = await app.inject({
        method: 'POST',
        url: '/api/cards',
        headers: { cookie: cookieHeader },
        payload: {
          name: 'Nubank',
          brand: 'mastercard',
          limitCents: 1000000,
          closingDay: 25,
          dueDay: 5,
          defaultPaymentAccountId: acc1Id,
        },
      });
      const cardId = cardRes.json().card.id;

      // 5. Lançar transferência (não deve distorcer receitas/despesas)
      const transferRes = await app.inject({
        method: 'POST',
        url: '/api/transactions',
        headers: { cookie: cookieHeader },
        payload: {
          type: 'transfer',
          description: 'Guardar na poupança',
          amountCents: 100000,
          date: '2026-12-01',
          accountId: acc1Id,
          destinationAccountId: acc2Id,
        },
      });
      expect(transferRes.statusCode).toBe(201);

      // 6. Lançar compra parcelada 6x de R$ 100,00 no cartão em 10/11/2026 (1ª parcela fatura 2026-12)
      const parcelRes = await app.inject({
        method: 'POST',
        url: '/api/transactions',
        headers: { cookie: cookieHeader },
        payload: {
          type: 'expense',
          description: 'TV 4K',
          amountCents: 60000,
          date: '2026-11-10',
          creditCardId: cardId,
          installments: 6,
        },
      });
      expect(parcelRes.statusCode).toBe(201);
      expect(parcelRes.json().transactions).toHaveLength(6);

      // 7. Pagar a fatura de 2026-12 (R$ 100,00) usando Conta Corrente
      const payRes = await app.inject({
        method: 'POST',
        url: `/api/cards/${cardId}/pay-invoice`,
        headers: { cookie: cookieHeader },
        payload: {
          billingMonth: '2026-12',
          accountId: acc1Id,
          amountCents: 10000,
          date: '2026-12-05',
        },
      });
      expect(payRes.statusCode).toBe(201);

      // 8. Conferir Dashboard de 2026-12:
      // - Saldo total = 500.000 + 100.000 - 10.000 (pagamento fatura) = 590.000
      // - Receita = 0 (transferência ignorada)
      // - Despesa = 10.000 (somente a 1ª parcela; pagamento da fatura NÃO duplicou!)
      // - Faturas em aberto em 2026-12 = 0 (já paga)
      const dashRes = await app.inject({
        method: 'GET',
        url: '/api/dashboard?month=2026-12',
        headers: { cookie: cookieHeader },
      });
      expect(dashRes.statusCode).toBe(200);
      const dash = dashRes.json();
      expect(dash.summary.totalBalanceCents).toBe(590000);
      expect(dash.summary.monthIncomeCents).toBe(0);
      expect(dash.summary.monthExpenseCents).toBe(10000);
      expect(dash.summary.openInvoicesTotalCents).toBe(0);
      // Previsão de faturas dos próximos 6 meses deve ter R$ 100,00 em cada mês (dez..mai)
      expect(dash.upcomingInvoices.map((u: { totalCents: number }) => u.totalCents)).toEqual([
        10000, 10000, 10000, 10000, 10000, 10000,
      ]);

      // 9. Testar backup JSON e export CSV
      const jsonRes = await app.inject({
        method: 'GET',
        url: '/api/data/backup/json',
        headers: { cookie: cookieHeader },
      });
      expect(jsonRes.statusCode).toBe(200);
      expect(jsonRes.json().data.accounts).toHaveLength(2);

      const csvRes = await app.inject({
        method: 'GET',
        url: '/api/data/export/csv?month=all',
        headers: { cookie: cookieHeader },
      });
      expect(csvRes.statusCode).toBe(200);
      expect(csvRes.body).toContain('TV 4K');

      // 10. Compra feita hoje (29/11) no cartão que fecha dia 25 cai na fatura 2027-01,
      // mas deve aparecer imediatamente em recentTransactions do Dashboard de 2026-11
      const nextInvoicePurchase = await app.inject({
        method: 'POST',
        url: '/api/transactions',
        headers: { cookie: cookieHeader },
        payload: {
          type: 'expense',
          description: 'Café Especial',
          amountCents: 2500,
          date: '2026-11-29',
          creditCardId: cardId,
          installments: 1,
        },
      });
      expect(nextInvoicePurchase.statusCode).toBe(201);

      const dashNov = await app.inject({
        method: 'GET',
        url: '/api/dashboard?month=2026-11',
        headers: { cookie: cookieHeader },
      });
      expect(dashNov.statusCode).toBe(200);
      expect(
        dashNov
          .json()
          .recentTransactions.some(
            (t: { description: string; billingMonth: string | null }) =>
              t.description === 'Café Especial' && t.billingMonth === '2027-01'
          )
      ).toBe(true);

      // 11. Preview CSV auto-detecta colunas padrão pt-BR
      const csvPreviewRes = await app.inject({
        method: 'POST',
        url: '/api/data/import/preview',
        headers: { cookie: cookieHeader },
        payload: {
          format: 'csv',
          content: 'Data;Descrição;Valor\r\n15/11/2026;Padaria;-32,50',
          targetAccountId: acc1Id,
        },
      });
      expect(csvPreviewRes.statusCode).toBe(200);
      expect(csvPreviewRes.json().autoDetected).toBe(true);

      // 12. Arquivar conta e cartão remove dos seletores ativos mas preserva histórico
      const archAccRes = await app.inject({
        method: 'PUT',
        url: `/api/accounts/${acc2Id}`,
        headers: { cookie: cookieHeader },
        payload: { archived: true },
      });
      expect(archAccRes.statusCode).toBe(200);
      expect(archAccRes.json().account.archived).toBe(true);
      expect(archAccRes.json().account.initialBalanceCents).toBe(100000);

      const activeAccs = await app.inject({
        method: 'GET',
        url: '/api/accounts',
        headers: { cookie: cookieHeader },
      });
      expect(
        activeAccs.json().accounts.some((a: { id: string }) => a.id === acc2Id)
      ).toBe(false);

      const archCardRes = await app.inject({
        method: 'PUT',
        url: `/api/cards/${cardId}`,
        headers: { cookie: cookieHeader },
        payload: { archived: true },
      });
      expect(archCardRes.statusCode).toBe(200);
      expect(archCardRes.json().card.archived).toBe(true);

      const activeCards = await app.inject({
        method: 'GET',
        url: '/api/cards',
        headers: { cookie: cookieHeader },
      });
      expect(activeCards.json().cards).toHaveLength(0);

      // Extrato histórico continua exibindo o nome da conta e cartão arquivados
      const txAllRes = await app.inject({
        method: 'GET',
        url: '/api/transactions?month=all',
        headers: { cookie: cookieHeader },
      });
      const allTxs = txAllRes.json().transactions as Array<{
        description: string;
        destinationAccountName: string | null;
        creditCardName: string | null;
      }>;
      expect(
        allTxs.find((t) => t.description === 'Guardar na poupança')
          ?.destinationAccountName
      ).toBe('Poupança');
      expect(
        allTxs.find((t) => t.description === 'Café Especial')?.creditCardName
      ).toBe('Nubank');

      // 13. Recálculo de billingMonth via PUT /api/transactions/:id ao trocar cartão e data + bloqueio em parcelados
      const cardBRes = await app.inject({
        method: 'POST',
        url: '/api/cards',
        headers: { cookie: cookieHeader },
        payload: {
          name: 'XP Infinite',
          brand: 'visa',
          limitCents: 1500000,
          closingDay: 20,
          dueDay: 28,
        },
      });
      const cardBId = cardBRes.json().card.id;

      // Reativa Nubank (fecha 25, vence 05) para testar troca entre cartões
      await app.inject({
        method: 'PUT',
        url: `/api/cards/${cardId}`,
        headers: { cookie: cookieHeader },
        payload: { archived: false },
      });

      const singleCardTxRes = await app.inject({
        method: 'POST',
        url: '/api/transactions',
        headers: { cookie: cookieHeader },
        payload: {
          type: 'expense',
          description: 'Jantar Cartão',
          amountCents: 15000,
          date: '2026-11-15', // No Nubank (fecha 25, vence 05) -> fatura 2026-12
          creditCardId: cardId,
          installments: 1,
        },
      });
      const singleCardTx = singleCardTxRes.json().transactions[0];
      expect(singleCardTx.billingMonth).toBe('2026-12');

      // Troca para XP Infinite (fecha 20, vence 28): dia 15 < 20 -> fatura 2026-11!
      const switchedRes = await app.inject({
        method: 'PUT',
        url: `/api/transactions/${singleCardTx.id}`,
        headers: { cookie: cookieHeader },
        payload: { creditCardId: cardBId },
      });
      expect(switchedRes.statusCode).toBe(200);
      expect(switchedRes.json().transaction.creditCardId).toBe(cardBId);
      expect(switchedRes.json().transaction.billingMonth).toBe('2026-11');
      expect(switchedRes.json().transaction.competenceMonth).toBe('2026-11');

      // Altera data para 2026-11-22 (após fechamento dia 20 no XP) -> fatura 2026-12!
      const shiftedDateRes = await app.inject({
        method: 'PUT',
        url: `/api/transactions/${singleCardTx.id}`,
        headers: { cookie: cookieHeader },
        payload: { date: '2026-11-22' },
      });
      expect(shiftedDateRes.statusCode).toBe(200);
      expect(shiftedDateRes.json().transaction.billingMonth).toBe('2026-12');
      expect(shiftedDateRes.json().transaction.competenceMonth).toBe('2026-12');

      // Tentar trocar cartão de uma parcela da compra TV 4K (6x) deve retornar 400
      const tvParcel = parcelRes.json().transactions[0];
      const blockedParcelSwitch = await app.inject({
        method: 'PUT',
        url: `/api/transactions/${tvParcel.id}`,
        headers: { cookie: cookieHeader },
        payload: { creditCardId: cardBId },
      });
      expect(blockedParcelSwitch.statusCode).toBe(400);

      // 14. Metas: aporte controle lógico vs transferência (com validação de conta obrigatória)
      await app.inject({
        method: 'PUT',
        url: `/api/accounts/${acc2Id}`,
        headers: { cookie: cookieHeader },
        payload: { archived: false },
      });

      const goalRes = await app.inject({
        method: 'POST',
        url: '/api/goals',
        headers: { cookie: cookieHeader },
        payload: {
          name: 'Notebook Novo',
          targetAmountCents: 500000,
          linkedAccountId: acc2Id,
        },
      });
      const goalId = goalRes.json().goal.id;

      // Erro 400 se pedir transferência sem conta de origem
      const badTransferContrib = await app.inject({
        method: 'POST',
        url: `/api/goals/${goalId}/contributions`,
        headers: { cookie: cookieHeader },
        payload: {
          type: 'deposit',
          amountCents: 50000,
          date: '2026-12-02',
          createTransaction: true,
        },
      });
      expect(badTransferContrib.statusCode).toBe(400);

      // Aporte com transferência válida de acc1 -> acc2 (não entra como despesa)
      const okTransferContrib = await app.inject({
        method: 'POST',
        url: `/api/goals/${goalId}/contributions`,
        headers: { cookie: cookieHeader },
        payload: {
          type: 'deposit',
          amountCents: 50000,
          date: '2026-12-02',
          accountId: acc1Id,
          createTransaction: true,
        },
      });
      expect(okTransferContrib.statusCode).toBe(201);
      expect(okTransferContrib.json().goal.savedAmountCents).toBe(50000);

      // Aporte puramente lógico (sem transferência) soma na meta sem mexer nas contas
      const logicContrib = await app.inject({
        method: 'POST',
        url: `/api/goals/${goalId}/contributions`,
        headers: { cookie: cookieHeader },
        payload: {
          type: 'deposit',
          amountCents: 25000,
          date: '2026-12-03',
          createTransaction: false,
        },
      });
      expect(logicContrib.statusCode).toBe(201);
      expect(logicContrib.json().goal.savedAmountCents).toBe(75000);

      // 15. Endurecimento de DELETE /api/accounts/:id e DELETE /api/cards/:id (409 com histórico, 200 quando vazio)
      const delUsedAcc = await app.inject({
        method: 'DELETE',
        url: `/api/accounts/${acc1Id}`,
        headers: { cookie: cookieHeader },
      });
      expect(delUsedAcc.statusCode).toBe(409);
      expect(delUsedAcc.json().code).toBe('ACCOUNT_HAS_TRANSACTIONS');

      const emptyAccRes = await app.inject({
        method: 'POST',
        url: '/api/accounts',
        headers: { cookie: cookieHeader },
        payload: { name: 'Conta Vazia Temp', type: 'cash', initialBalanceCents: 0 },
      });
      const delEmptyAcc = await app.inject({
        method: 'DELETE',
        url: `/api/accounts/${emptyAccRes.json().account.id}`,
        headers: { cookie: cookieHeader },
      });
      expect(delEmptyAcc.statusCode).toBe(200);

      const delUsedCard = await app.inject({
        method: 'DELETE',
        url: `/api/cards/${cardId}`,
        headers: { cookie: cookieHeader },
      });
      expect(delUsedCard.statusCode).toBe(409);
      expect(delUsedCard.json().code).toBe('CARD_HAS_TRANSACTIONS');

      const emptyCardRes = await app.inject({
        method: 'POST',
        url: '/api/cards',
        headers: { cookie: cookieHeader },
        payload: {
          name: 'Cartão Vazio Temp',
          brand: 'elo',
          limitCents: 100000,
          closingDay: 10,
          dueDay: 20,
        },
      });
      const delEmptyCard = await app.inject({
        method: 'DELETE',
        url: `/api/cards/${emptyCardRes.json().card.id}`,
        headers: { cookie: cookieHeader },
      });
      expect(delEmptyCard.statusCode).toBe(200);

      // 16. Endpoint leve GET /api/transactions/suggestions retorna a última categoria usada por descrição
      const cats = catRes.json().categories as Array<{
        id: string;
        name: string;
        type: string;
      }>;
      const catOld = cats.find((c) => c.name === 'Compras')!;
      const catLatest = cats.find((c) => c.name === 'Supermercado')!;

      await app.inject({
        method: 'POST',
        url: '/api/transactions',
        headers: { cookie: cookieHeader },
        payload: {
          type: 'expense',
          description: 'Mercado Bairro',
          amountCents: 4500,
          date: '2026-11-05',
          accountId: acc1Id,
          categoryId: catOld.id,
        },
      });
      await app.inject({
        method: 'POST',
        url: '/api/transactions',
        headers: { cookie: cookieHeader },
        payload: {
          type: 'expense',
          description: 'Mercado Bairro',
          amountCents: 6200,
          date: '2026-11-28',
          accountId: acc1Id,
          categoryId: catLatest.id,
        },
      });

      const sugRes = await app.inject({
        method: 'GET',
        url: '/api/transactions/suggestions?type=expense&limit=50',
        headers: { cookie: cookieHeader },
      });
      expect(sugRes.statusCode).toBe(200);
      const mercadoSug = (
        sugRes.json().suggestions as Array<{
          description: string;
          categoryId: string | null;
          count: number;
          lastDate: string;
        }>
      ).find((s) => s.description === 'Mercado Bairro');
      expect(mercadoSug).toMatchObject({
        description: 'Mercado Bairro',
        categoryId: catLatest.id,
        count: 2,
        lastDate: '2026-11-28',
      });
    } finally {
      await app.close();
    }
  });
});
