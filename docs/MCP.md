# Guia do Servidor MCP — Aurum Finanças

O **Aurum Finanças** inclui um servidor **Model Context Protocol (MCP)** nativo, seguro e completo para conectar modelos e agentes de IA — como **Meta Muse**, **Muse Code**, **Muse Spark**, **Claude**, **ChatGPT**, **Cursor** e **Antigravity** — ao seu controle financeiro pessoal.

---

## 1. Arquitetura e Transportes

| Transporte | Endpoint / Comando | Quando usar |
| --- | --- | --- |
| **Streamable HTTP (remoto / nuvem)** | `POST /mcp` (stateless JSON-RPC) | **Meta Muse (App/Web)**, **Muse Code (remoto)**, **Claude Web**, **ChatGPT Connectors**, agentes na nuvem |
| **Stdio (local)** | `node dist/server/mcp-stdio.js` (ou `npm run mcp:stdio`) | **Muse Code (local)**, **Claude Desktop**, **Cursor**, **Antigravity CLI** sem expor porta HTTP |

### Endpoints OAuth 2.1 e Descoberta (MCP Auth Spec)
- `GET /.well-known/oauth-protected-resource` e `GET /.well-known/oauth-protected-resource/mcp` (RFC 9728)
- `GET /.well-known/oauth-authorization-server` (RFC 8414)
- `POST /oauth/register` — Dynamic Client Registration (RFC 7591)
- `GET` / `POST /oauth/authorize` — Tela de login + consentimento com **PKCE S256 obrigatório** e possibilidade de restringir escopos
- `POST /oauth/token` — Troca de `authorization_code` e `refresh_token` com rotação automática
- `POST /oauth/revoke` — Revogação RFC 7009

---

## 2. Modelo de Segurança (Defense in Depth)

1. **Autenticação obrigatória (Fail-Closed):** tanto o transporte HTTP (`/mcp`) quanto o Stdio (`AURUM_MCP_TOKEN`) exigem credencial válida. Requisições sem token recebem `401 Unauthorized` com cabeçalho `WWW-Authenticate` apontando para os metadados OAuth 2.1.
2. **Escopos granulares (Princípio do Menor Privilégio):**
   - `mcp:read` — Apenas leitura (padrão recomendado). Ferramentas de escrita e exclusão **nem sequer são expostas** em `tools/list`.
   - `mcp:write` — Criar/editar contas, cartões, categorias, lançamentos, orçamentos, AUVP, reserva, metas, recorrências, compromissos e registrar pagamentos.
   - `mcp:delete` — Exclusões e estorno de compromissos (sempre exige também `confirm: true` explícito + anotação MCP `destructiveHint: true`).
3. **Fronteira rígida (nunca exposto via MCP):** gerenciamento de usuários, senhas, sessões web, download de backup `.db` SQLite, restauração JSON e criação/revogação de tokens MCP só podem ser feitos por humanos autenticados na interface web.
4. **Criptografia & Proteções OAuth 2.1:**
   - Todos os tokens (PATs `aurum_mcp_*`, access tokens `aurum_oa_*`, refresh tokens `aurum_or_*`, códigos e secrets) são armazenados **exclusivamente como hash HMAC-SHA256** com `APP_SECRET`.
   - **PKCE S256 obrigatório** (rejeita `plain`), validação estrita de `redirect_uri` (apenas `https://` ou loopback `http://localhost`), proteção anti-CSRF na tela de consentimento, proteção contra replay de `authorization_code` (RFC 6749 §10.5) e detecção de reutilização de `refresh_token` rotacionado (revoga automaticamente todas as sessões do cliente).
   - **Rate limiting dedicado** em `/mcp`, `/oauth/register`, `/oauth/token` e login no `/oauth/authorize`.
   - **Proteção contra DNS rebinding** via `MCP_ALLOWED_HOSTS` e política CORS via `MCP_ALLOWED_ORIGINS`.
5. **Auditoria e Kill Switch:**
   - Toda chamada de ferramenta, leitura de recurso ou tentativa negada fica registrada em **Ferramentas → MCP & Agentes**.
   - Botão **Revogar tudo** encerra todos os tokens Bearer e conexões OAuth imediatamente.
   - Variável `MCP_ENABLED=false` desliga todo o servidor MCP e OAuth.

---

## 3. Variáveis de Ambiente (`.env`)

| Variável | Padrão | Descrição |
| --- | --- | --- |
| `MCP_ENABLED` | `true` | Habilita ou desabilita `/mcp`, `/oauth/*` e `/.well-known/*`. |
| `MCP_OAUTH_ENABLED` | `true` | Habilita o servidor OAuth 2.1 integrado (defina `false` para aceitar apenas Tokens Bearer). |
| `MCP_PUBLIC_URL` | *(auto)* | Origem HTTPS pública canônica (ex.: `https://financas.seudominio.com`). **Recomendado em produção** atrás de reverse proxy para evitar spoofing do cabeçalho `Host` nos metadados OAuth e `resource`. |
| `MCP_ALLOWED_ORIGINS` | *(vazio)* | Lista separada por vírgulas de origens CORS extras (para clientes MCP web). |
| `MCP_ALLOWED_HOSTS` | *(vazio)* | Lista separada por vírgulas de `Host` permitidos no `/mcp` (proteção contra DNS rebinding). |

---

## 4. Como Conectar Clientes e Agentes

### A. Meta Muse (App / Web — Conector Remoto via OAuth 2.1)
Como o Meta Muse executa na nuvem, ele precisa acessar seu Aurum em uma URL **HTTPS pública** (ex.: via Caddy, Nginx, Cloudflare Tunnel ou Tailscale Funnel) com `TRUST_PROXY` e `MCP_PUBLIC_URL` configurados no `.env`.

1. Publique seu Aurum em HTTPS (veja [`docs/SELF_HOSTING.md`](SELF_HOSTING.md)) e configure:
   ```dotenv
   TRUST_PROXY=127.0.0.1
   COOKIE_SECURE=true
   MCP_PUBLIC_URL=https://financas.seudominio.com
   ```
2. No chat do **Meta Muse**, envie:
   > `Build a custom MCP connector to my Aurum Finanças server at https://financas.seudominio.com/mcp. Connect to it, sign in when prompted, and save it as a reusable skill.`
3. Quando o Meta Muse abrir a tela de login/consentimento do Aurum (`/oauth/authorize`), faça login com sua conta Aurum, escolha os escopos desejados (você pode desmarcar `mcp:write` / `mcp:delete` se quiser somente leitura) e clique em **Autorizar acesso**.

---

### B. Muse Code (`~/.config/muse/settings.json`)

#### Opção 1 — Streamable HTTP (com Token Bearer)
1. Acesse **Ferramentas → MCP & Agentes** no Aurum e gere um token (ex.: nome `Muse Code`, escopos `mcp:read` ou `mcp:read + mcp:write`).
2. Adicione em `~/.config/muse/settings.json`:

```json
{
  "schema_version": 1,
  "mcp_servers": {
    "aurum_financas": {
      "enabled": true,
      "mode": "default",
      "transport": "streamable_http",
      "url": "https://financas.seudominio.com/mcp",
      "headers": {
        "Authorization": "Bearer aurum_mcp_SEU_TOKEN_AQUI"
      }
    }
  }
}
```

#### Opção 2 — Stdio Local (sem expor HTTP)
Ideal quando o Muse Code roda na mesma máquina do banco SQLite:

```json
{
  "schema_version": 1,
  "mcp_servers": {
    "aurum_financas": {
      "enabled": true,
      "mode": "default",
      "transport": "stdio",
      "command": "node",
      "args": ["/caminho/para/aurum-financas/dist/server/mcp-stdio.js"],
      "env": {
        "DATABASE_PATH": "/caminho/para/aurum-financas/data/aurum.db",
        "APP_SECRET": "MESMO_APP_SECRET_DO_ENV",
        "AURUM_MCP_TOKEN": "aurum_mcp_SEU_TOKEN_AQUI"
      },
      "framing": "json-line"
    }
  }
}
```

---

### C. Claude / Cursor / Antigravity / Muse Spark (Custom Agents)

```json
{
  "mcpServers": {
    "aurum_financas": {
      "type": "streamable-http",
      "url": "https://financas.seudominio.com/mcp",
      "headers": {
        "Authorization": "Bearer aurum_mcp_SEU_TOKEN_AQUI"
      }
    }
  }
}
```

> **Dica de Reverse Proxy (Nginx/Caddy):** o endpoint `/mcp` já responde em JSON puro stateless (sem precisar manter conexões SSE infinitas), mas garanta que os caminhos `/mcp`, `/oauth/*` e `/.well-known/*` sejam encaminhados normalmente ao upstream `127.0.0.1:3000`.

---

## 5. Catálogo Completo de Ferramentas, Recursos e Prompts

### Ferramentas (`tools`)
- **Visão Geral & Análises (`mcp:read`):** `get_financial_overview`, `get_due_soon`, `get_spending_analytics`, `get_transaction_suggestions`
- **Contas:** `list_accounts`, `create_account`, `update_account`, `delete_account`
- **Cartões & Faturas:** `list_credit_cards`, `list_invoices`, `get_card_invoice`, `create_credit_card`, `update_credit_card`, `pay_card_invoice`, `delete_credit_card`
- **Lançamentos:** `list_transactions`, `get_transaction`, `create_transaction`, `update_transaction`, `set_transaction_status`, `delete_transaction`
- **Categorias:** `list_categories`, `create_category`, `update_category`, `delete_category`
- **Orçamentos, AUVP & Reserva:** `get_budgets`, `upsert_budget`, `copy_budgets`, `delete_budget`, `get_auvp_budget`, `update_auvp_config`, `get_emergency_fund`, `update_emergency_fund_config`
- **Metas / Caixinhas:** `list_goals`, `list_goal_contributions`, `create_goal`, `update_goal`, `add_goal_contribution`, `delete_goal`
- **Recorrências:** `list_recurring_rules`, `create_recurring_rule`, `update_recurring_rule`, `materialize_recurring`, `delete_recurring_rule`
- **Dívidas & Compromissos:** `list_obligations`, `create_obligation`, `pay_obligation`, `reverse_obligation_payment`

### Recursos (`resources` — `mcp:read`)
- `aurum://overview/current`
- `aurum://accounts`
- `aurum://cards`
- `aurum://categories`
- `aurum://goals`
- `aurum://obligations`

### Prompts Especialistas (`prompts`)
- `monthly_financial_review` — Revisão financeira mensal completa (FreeNow, AUVP, faturas, reserva e plano de ação)
- `smart_expense_capture` — Fluxo guiado para lançar despesa/parcelamento com auto-categorização baseada no histórico
- `invoice_audit` — Auditoria completa de faturas do mês e impacto no caixa
- `debt_and_goals_plan` — Diagnóstico integrado de compromissos/dívidas vs reserva de emergência e metas
