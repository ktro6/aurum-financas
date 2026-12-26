import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { AppDatabase } from '../db/index.js';
import type { McpPrincipal } from './security.js';
import { registerMcpResourcesAndPrompts } from './resources-prompts.js';
import { registerGoalsAndRecurringTools } from './tools/goals-recurring.tools.js';
import { registerObligationTools } from './tools/obligations.tools.js';
import { registerOverviewTools } from './tools/overview.tools.js';
import { registerPlanningTools } from './tools/planning.tools.js';
import {
  createMcpToolRegistrationContext,
  type McpExecutionContext,
} from './tools/shared.js';
import { registerTransactionTools } from './tools/transactions.tools.js';
import { registerWalletTools } from './tools/wallet.tools.js';

export type { McpExecutionContext } from './tools/shared.js';

export function createAurumMcpServer(
  db: AppDatabase,
  principal: McpPrincipal,
  execCtx: McpExecutionContext
): McpServer {
  const server = new McpServer(
    {
      name: 'aurum-financas',
      version: '1.0.0',
    },
    {
      capabilities: {
        tools: {},
        resources: {},
        prompts: {},
      },
      maxToolInputElements: 500,
      instructions:
        'Aurum Finanças MCP Server — gestão financeira pessoal e familiar em BRL. ' +
        'Todos os valores monetários em parâmetros de entrada são inteiros em CENTAVOS (ex.: R$ 150,00 = 15000). ' +
        'Datas usam formato ISO AAAA-MM-DD e meses usam AAAA-MM. ' +
        'Antes de criar lançamentos, consulte list_accounts, list_credit_cards e list_categories (ou get_transaction_suggestions) para escolher os IDs corretos. ' +
        'Operações destrutivas exigem escopo mcp:delete e confirm=true.',
    }
  );

  const ctx = createMcpToolRegistrationContext(server, db, principal, execCtx);

  registerOverviewTools(ctx);
  registerWalletTools(ctx);
  registerTransactionTools(ctx);
  registerPlanningTools(ctx);
  registerGoalsAndRecurringTools(ctx);
  registerObligationTools(ctx);
  registerMcpResourcesAndPrompts(ctx);

  return server;
}
