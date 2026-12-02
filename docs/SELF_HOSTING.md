# Guia de Auto-hospedagem — Aurum Finanças

Este guia cobre a implantação segura do **Aurum Finanças** em servidor próprio (VPS Linux, homelab, Raspberry Pi ou máquina local) usando Docker Compose ou Node.js 22+.

---

## 1. Requisitos

- **Docker Engine** e **Docker Compose v2** (recomendado) **ou** **Node.js >= 22** (para execução nativa)
- **Memória RAM:** 512 MB+ livres
- **Armazenamento:** persistência para o arquivo SQLite em `./data/aurum.db`
- **Para exposição na internet:** um **Reverse Proxy com HTTPS** (Caddy, Nginx, Traefik ou Cloudflare Tunnel)

---

## 2. Variáveis de Ambiente (`.env`)

Copie o modelo e gere um `APP_SECRET` criptográfico antes de subir pela primeira vez:

```bash
cp .env.example .env
```

```bash
# Linux / macOS / Git Bash
openssl rand -hex 32
```

| Variável | Padrão | Descrição |
| --- | --- | --- |
| `PORT` | `3000` | Porta HTTP exposta pelo processo e mapeada no host pelo Compose. |
| `BIND_HOST` | `127.0.0.1` | IP de bind no host pelo Docker Compose. Mantenha `127.0.0.1` atrás de reverse proxy/VPN; use `0.0.0.0` apenas para acesso direto na LAN. |
| `HOST` | `0.0.0.0` | Interface de escuta dentro do container Docker. |
| `DATABASE_PATH` | `/app/data/aurum.db` | Caminho do banco SQLite (no Docker deve apontar para dentro do volume `/app/data`). |
| `APP_SECRET` | *(obrigatório)* | Segredo de **32+ caracteres aleatórios** para assinar tokens de sessão. Em `NODE_ENV=production`, o servidor recusa iniciar se estiver ausente, fraco ou com valor de exemplo. |
| `TZ` | `America/Sao_Paulo` | Fuso horário usado para cálculo de data atual, vencimentos e competência mensal. |
| `TRUST_PROXY` | `false` | Política de confiança em cabeçalhos `X-Forwarded-For` / `X-Forwarded-Proto` no Fastify (`false`, `127.0.0.1`, `loopback`, CIDR ou lista separada por vírgulas). **Nota:** contagens numéricas de hops (ex.: `1`) são rejeitadas por segurança (fail-closed) no Fastify 5. |
| `COOKIE_SECURE` | `auto` | `true` exige HTTPS no cookie de sessão; `false` permite HTTP na LAN; `auto` usa `request.protocol === 'https'` (depende de `TRUST_PROXY` atrás de proxy). |
| `SESSION_TTL_DAYS` | `30` | Validade da sessão de login em dias. |
| `NODE_ENV` | `production` | Modo de execução (`production` ativa validações estritas de `APP_SECRET`). |

---

## 3. Cenários de Implantação

### Cenário A — Uso Local (`localhost`) via Docker Compose

Ideal para rodar no próprio computador ou servidor acessado via túnel SSH:

1. Configure o `.env` com um `APP_SECRET` gerado, mantendo os padrões seguros:
   ```dotenv
   BIND_HOST=127.0.0.1
   TRUST_PROXY=false
   COOKIE_SECURE=auto
   ```
2. Suba o container:
   ```bash
   docker compose up -d --build
   ```
3. Acesse `http://localhost:3000` e crie a conta administradora na tela de **Configuração Inicial**.

---

### Cenário B — Rede Local (LAN) sem Reverse Proxy

Use **apenas em rede privada confiável** (ex.: sua rede residencial):

1. No `.env`, permita escuta na rede local e cookies em HTTP local:
   ```dotenv
   BIND_HOST=0.0.0.0
   TRUST_PROXY=false
   COOKIE_SECURE=false
   ```
2. Suba com `docker compose up -d --build` e acesse `http://<IP-DO-SERVIDOR>:3000`.
3. Restrinja a porta `3000` no firewall do host (`ufw` / `iptables`) apenas para a sub-rede local, lembrando que o `BIND_HOST=0.0.0.0` faz o NAT do Docker publicar na interface de rede.

---

### Cenário C — VPN Privada (Tailscale / WireGuard)

Forma mais simples de acessar de fora de casa sem abrir portas nem expor login na internet:

- **Com Tailscale Serve (HTTPS automático dentro da tailnet):**
  1. Mantenha `BIND_HOST=127.0.0.1`, defina `TRUST_PROXY=127.0.0.1` e `COOKIE_SECURE=true` no `.env`.
  2. Suba o container (`docker compose up -d --build`).
  3. Publique somente para sua tailnet:
     ```bash
     tailscale serve --bg http://127.0.0.1:3000
     ```
- **Acesso direto pelo IP da VPN (HTTP):** ajuste `BIND_HOST=<IP-DA-INTERFACE-VPN>`, `TRUST_PROXY=false` e `COOKIE_SECURE=false`.

---

### Cenário D — VPS / Domínio Público com Reverse Proxy + HTTPS

Nunca exponha o servidor Node/Fastify diretamente na internet em HTTP puro. Use um reverse proxy terminando TLS e encaminhando para `127.0.0.1:3000`.

Configure no `.env`:

```dotenv
BIND_HOST=127.0.0.1
TRUST_PROXY=127.0.0.1
COOKIE_SECURE=true
```

> Se o reverse proxy estiver rodando em **outro container Docker** na mesma rede bridge (sem passar por `127.0.0.1`), use o CIDR da rede Docker ou `uniquelocal` em `TRUST_PROXY` (ex.: `TRUST_PROXY=172.16.0.0/12` ou `TRUST_PROXY=127.0.0.1,172.16.0.0/12`) para que `X-Forwarded-For` e o rate limit por IP real funcionem corretamente.

#### Exemplo com Caddy (HTTPS automático Let's Encrypt)

```caddyfile
financas.seudominio.com {
    reverse_proxy 127.0.0.1:3000
}
```

#### Exemplo com Nginx

```nginx
server {
    listen 443 ssl http2;
    server_name financas.seudominio.com;

    # Certificados SSL (ex.: Certbot / Let's Encrypt)
    ssl_certificate     /etc/letsencrypt/live/financas.seudominio.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/financas.seudominio.com/privkey.pem;

    # Permite importar extratos CSV/OFX (até 15 MB) e restaurar backup JSON (até 20 MB)
    client_max_body_size 25m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

#### Exemplo com Cloudflare Tunnel (`cloudflared`)

- Aponte o serviço do túnel para `http://127.0.0.1:3000` (ou `http://aurum-financas:3000` em rede Docker compartilhada).
- Configure `TRUST_PROXY=127.0.0.1` (se `cloudflared` estiver no host) ou o IP/CIDR da rede Docker do túnel, e `COOKIE_SECURE=true`.

---

### Cenário E — Execução Nativa sem Docker (Node.js 22+)

1. Instale dependências e gere o build de produção:
   ```bash
   npm ci
   npm run build
   ```
2. Defina as variáveis de ambiente (`NODE_ENV=production`, `APP_SECRET`, `DATABASE_PATH`, `PORT`, `HOST`, `TRUST_PROXY`, `COOKIE_SECURE`, `TZ`) e inicie o servidor:
   ```bash
   npm start
   ```
3. Para manter ativo em produção no Linux, utilize `systemd` ou `pm2` carregando o arquivo `.env`.

---

## 4. Permissões em Linux (UID `1001`)

A imagem Docker executa como usuário **non-root** `aurum` (`UID 1001`, `GID 1001`).

Se você criar manualmente a pasta `./data` no servidor Linux antes do primeiro `docker compose up`, garanta que ela pertença ao UID `1001`:

```bash
mkdir -p ./data
chown -R 1001:1001 ./data
```

Sem isso, o SQLite falhará ao criar ou escrever em `/app/data/aurum.db`.

---

## 5. Atualização da Aplicação

1. Faça um backup preventivo pela interface (**Ferramentas → Backup & Exportação**) ou via shell.
2. Atualize o código e reconstrua a imagem:
   ```bash
   git pull
   docker compose up -d --build
   ```
3. As migrations do Drizzle/SQLite em `server/src/db/migrations` são aplicadas automaticamente no boot.

---

## 6. Backup e Restauração

### Pela Interface Web
- **Baixar banco (.db):** exclusivo de `admin`, gera snapshot consistente via `VACUUM INTO`.
- **Baixar JSON completo (.json):** exporta contas, cartões, categorias, regras/skips de recorrência, lançamentos, orçamentos, metas e configurações AUVP.
- **Restaurar Backup (.json):** exclusivo de `admin` na aba **Backup & Exportação**; valida integridade referencial, substitui os registros financeiros em transação atômica e preserva usuários e sessões atuais.

### Backup Automático via Cron no Host Linux (SQLite WAL)

Se tiver o `sqlite3` instalado no host, faça backup online seguro com `.backup` sem parar o container:

```bash
# Exemplo diário às 03:00 (crontab -e)
0 3 * * * sqlite3 /caminho/aurum-financas/data/aurum.db ".backup '/caminho/backups/aurum-$(date +\%F).db'"
```

Ou parando brevemente o serviço:

```bash
docker compose stop
cp ./data/aurum.db ./backups/aurum-$(date +%F).db
docker compose start
```

### Restauração de arquivo `.db` no Volume Docker

```bash
docker compose down
rm -f ./data/aurum.db-wal ./data/aurum.db-shm
cp /caminho/do/aurum-backup.db ./data/aurum.db
chown 1001:1001 ./data/aurum.db
docker compose up -d
```

---

## 7. Segurança e Troubleshooting

- **Erro `APP_SECRET ausente, fraco ou com valor padrão`:** gere um segredo novo com `openssl rand -hex 32` e salve em `.env`.
- **Login volta para a tela de login após entrar:** verifique se `COOKIE_SECURE=true` está sendo acessado em `http://` puro. Em acesso local sem TLS, use `COOKIE_SECURE=false` ou `auto` com `TRUST_PROXY=false`.
- **Erro `413` ao importar extrato ou restaurar JSON no Nginx:** aumente `client_max_body_size` para `25m;` no bloco `server` do Nginx.
- **Erro `429 Muitas tentativas de login` bloqueando vários usuários atrás de proxy:** o rate limit controla **5 falhas em 15 min** por `(IP, e-mail)` e **20 falhas em 15 min** por IP. Se `TRUST_PROXY` não estiver configurado para confiar no seu proxy, todas as requisições aparecerão como vindas do mesmo IP (`127.0.0.1` ou IP do container do proxy).
- **Cabeçalhos de segurança:** a aplicação já envia `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Cross-Origin-Opener-Policy: same-origin` e `Cache-Control: no-store` nas rotas `/api/*`, além de bloqueio global contra mutações `Sec-Fetch-Site: cross-site`.
