# Aurum Finanças — Organização Financeira Pessoal Self-Hosted

Aplicação web completa de organização financeira pessoal (PWA para celular e desktop), 100% em Português (`pt-BR`), moeda em Real (`R$ 1.234,56`), datas em `DD/MM/AAAA`, zero telemetria e pronta para rodar localmente via Docker com todos os dados persistidos em um único arquivo SQLite (modo WAL).

## Principais Recursos

- **Precisão Financeira:** Todos os valores monetários armazenados como `INTEGER` em centavos (`R$ 10,50` = `1050`).
- **Privacidade Total:** Roda 100% offline na sua rede local (fontes e ícones empacotados localmente, sem APIs externas).
- **Autenticação Self-Hosted:** Tela de setup inicial para o administrador, senhas com `bcrypt` (cost 12), sessões seguras em cookie `HttpOnly` e suporte opcional a membros familiares.
- **Contas & Cartões de Crédito:** Cálculo automático de saldo atual, fechamento/vencimento de faturas no padrão bancário brasileiro, pagamento de fatura sem dupla contagem de despesas e acompanhamento de limite disponível.
- **Transações, Parcelas e Recorrências:** Receitas, despesas, transferências entre contas, parcelamentos vinculados por `installment_group_id` com divisão exata de centavos, contas fixas/assinaturas (semanal/mensal/anual) e botão flutuante `+` para lançamento rápido em menos de 5 segundos.
- **Categorias, Orçamento e Metas:** Categorias e subcategorias personalizáveis (com seed completo em pt-BR), tetos mensais com barras de progresso (verde/amarelo/laranja/vermelho) e metas/caixinhas com histórico de aportes.
- **Dashboard & Previsão:** Cards consolidados, gráficos interativos (Recharts) e previsão de faturas dos próximos 6 meses somando parcelamentos e recorrências.
- **Importação & Backup:** Importação de extratos `.csv` e `.ofx` com pré-visualização, mapeamento de colunas, detecção de duplicatas e opção de desfazer lote; exportação `.csv` e backup completo `.db` (via `VACUUM INTO`) ou `.json`.
- **Servidor MCP Seguro (IA & Agentes):** Integração nativa via **Streamable HTTP (`/mcp`)** e **Stdio local** para conectar **Meta Muse**, **Muse Code**, **Claude**, **Cursor** e agentes próprios — com **OAuth 2.1 + PKCE**, tokens Bearer com escopos granulares (`mcp:read`, `mcp:write`, `mcp:delete`), tela de gestão em **Ferramentas → MCP & Agentes** e log de auditoria. Veja [`docs/MCP.md`](docs/MCP.md).

---

## Como Subir com Docker (Produção)

### 1. Prepare o arquivo `.env`

```bash
cp .env.example .env
```

Edite o `.env` e gere um `APP_SECRET` forte:

```bash
# Linux / macOS / Git Bash
openssl rand -hex 32
```

### 2. Inicie o container

```bash
docker compose up -d --build
```

As **migrations do SQLite rodam automaticamente** na inicialização do container e o banco é salvo em `./data/aurum.db`.

Acesse no navegador: `http://localhost:3000` (por padrão o `docker-compose.yml` faz bind apenas em `127.0.0.1` via `BIND_HOST=127.0.0.1`, evitando expor a porta `3000` fora do host e contornar o firewall via NAT do Docker).
No primeiro acesso, será exibida automaticamente a tela de **Configuração Inicial** para criar a conta administradora.

### 3. Executando atrás de Reverse Proxy, VPN ou na Rede Local

Por padrão seguro, a aplicação sobe com `BIND_HOST=127.0.0.1` (somente loopback no host), `TRUST_PROXY=false` (ignora cabeçalhos `X-Forwarded-For` / `X-Forwarded-Proto` enviados por clientes diretos) e `COOKIE_SECURE=auto`:

- **Nginx / Caddy / Traefik / Cloudflare Tunnel:** Mantenha `BIND_HOST=127.0.0.1`, aponte o upstream para `http://127.0.0.1:3000` (ou `http://aurum-financas:3000` em uma rede Docker compartilhada sem publicar porta no host) e configure no `.env`:
  - `TRUST_PROXY=127.0.0.1` (ou `loopback`, ou o IP/CIDR do proxy, ex.: `127.0.0.1,172.16.0.0/12`) para que o Fastify valide apenas o peer confiável e use o último valor de `X-Forwarded-Proto`.
  - `COOKIE_SECURE=true` (recomendado em HTTPS público) ou `auto`.
- **Acesso direto em HTTP na rede local (sem reverse proxy):** Se quiser acessar via IP da LAN (ex.: `http://192.168.1.50:3000`), defina explicitamente `BIND_HOST=0.0.0.0`, mantenha `TRUST_PROXY=false` e `COOKIE_SECURE=false` (ou `auto`).

> Para exemplos completos de configuração (Caddy, Nginx, Cloudflare Tunnel, Tailscale, execução nativa sem Docker, permissões UID `1001` no Linux e cron de backup), consulte o [**Guia de Auto-hospedagem (`docs/SELF_HOSTING.md`)**](docs/SELF_HOSTING.md).

---

## Como Fazer Backup e Restaurar Dados

### Backup pela Interface Web (Recomendado)
1. Acesse **Ferramentas → Backup & Exportação**.
2. Clique em **Baixar banco (.db)** para obter um snapshot íntegro gerado via `VACUUM INTO` (consolida commits pendentes do WAL com o sistema online).
3. Opcionalmente, baixe também o **JSON completo** ou o **CSV** das transações.

### Backup via Terminal (Cron / Servidor)
Como o SQLite utiliza modo WAL, copie o banco de forma consistente usando o endpoint autenticado ou parando brevemente o container:

```bash
docker compose stop
cp ./data/aurum.db ./backup-aurum-$(date +%Y-%m-%d).db
docker compose start
```

### Restauração de Backup (`.db`)

```bash
# 1. Pare o container
docker compose down

# 2. Remova arquivos temporários WAL/SHM antigos e restaure o arquivo .db
rm -f ./data/aurum.db-wal ./data/aurum.db-shm
cp /caminho/do/seu/aurum-backup.db ./data/aurum.db

# 3. Suba novamente
docker compose up -d
```

---

## Desenvolvimento Local e Testes

```bash
# Instalar dependências
npm install

# Rodar API (porta 3000) + Frontend Vite (porta 5173) em paralelo
npm run dev

# Rodar suíte de testes automatizados (saldo, parcelas, faturas, importação e API)
npm test

# Validar tipagem e build de produção
npm run typecheck
npm run build
```
