# DESIGN.md — Aurum Finanças

Sistema visual documentado combinando **Astryx** (`@astryxdesign/core` + tema compilado `aurum`), **Impeccable** (`mode-operate`, `craft-floor`, `typeset`, `distill`, `clarify`, `polish`) e **Taste-Skill** (`system`, `cards`, `motion`), mantendo fidelidade à identidade executiva escura + dourado champagne.

---

## 1. Modo de Superfície e Identidade

- **Modo:** `Operate` (ferramenta financeira de uso diário — previsibilidade espacial, legibilidade imediata e velocidade operacional acima de ornamento).
- **Personalidade:** Executiva, serena e precisa. Wordmark tipográfico limpo (**AURUM**), zero decorações supérfluas, interface 90–95% neutra com cor cumprindo papéis semânticos claros.
- **Tema padrão:** Modo Escuro (*Obsidiana Fosca + Ouro Champagne*), com alternativa em Modo Claro (*Marfim Quente + Ouro Antigo*) em paridade WCAG AA+, compilado via `astryx theme build` em [aurumTheme.ts](client/src/themes/aurum/aurumTheme.ts).

---

## 2. Paleta Semântica (`client/src/index.css` + `client/src/themes/aurum/aurumTheme.ts`)

| Token | Escuro (Padrão) | Claro | Papel |
| --- | --- | --- | --- |
| `--bg-shell` | `#101012` | `#F1EFE9` | Topbar, sidebar compacta e bottom nav |
| `--bg-canvas` | `#18181B` | `#F7F6F2` | Fundo principal da área de trabalho |
| `--bg-surface` | `#202024` | `#FFFFFF` | Cards, tabelas e diálogos |
| `--border-subtle` | `#2F2F37` | `#E3DED4` | Hairlines de 1px e divisores |
| `--text-primary` | `#F5F5F7` | `#17171A` | Títulos, valores principais |
| `--text-secondary` | `#C9C9D2` | `#43434C` | Labels de formulário e células secundárias |
| `--text-muted` | `#9A9AA6` | `#5C5C66` | Metadados (contraste ≥ 4.5:1) |
| `--accent-gold` | `#DDB15B` | `#9E6F1E` | CTA primário, cabeçalho de tabela, aba ativa, anel de foco |
| `--accent-gold-fg` | `#141416` | `#FFFFFF` | Texto sobre `--accent-gold` |
| `--accent-emerald` | `#52C785` | `#17824A` | Receitas, saldo positivo, orçamento saudável (`<= 75%`) |
| `--accent-warning` | `#EAB308` | `#B47806` | Atenção de orçamento (`75%–95%`) |
| `--accent-danger` | `#F06565` | `#C72C2C` | Despesas, estourado (`> 100%`), ações destrutivas |

---

## 3. Tipografia & Números

- **Família única empacotada localmente (100% offline):** `Plus Jakarta Sans` (`@fontsource/plus-jakarta-sans`, pesos 400, 500, 600, 700, 800).
- **Compensação perceptual no escuro (`typeset.md`):** `line-height: 1.6` e `letter-spacing: 0.008em` no corpo escuro para manter conforto visual.
- **Hierarquia semântica:** Todo ecrã possui exatamente um `<h1>` (`PageHeader` nas páginas sem abas; título acessível no `SubNavTabs` nas páginas multi-aba), seguido por `<h2>`/`<h3>` sem pular níveis.
- **Valores monetários e datas:** Classe `.num` com `font-variant-numeric: tabular-nums lining-nums` para alinhamento vertical exato sem monospace artificial.
- **Quebra de linhas & medida:** `text-wrap: balance` em títulos (`h1–h4`), `text-wrap: pretty` em parágrafos (medida máxima `65ch`), links com `text-underline-offset: 3px`.
- **Mobile (`< 640px`):** Inputs mantêm mínimo de `16px` para impedir zoom automático no iOS Safari; alvos tocáveis ≥ 44px.

---

## 4. Superfícies, Hierarquia e Regras Estruturais

- **Sem caixas aninhadas nem filetes laterais:** Nunca colocar cards dentro de cards; listas internas e formulários agrupados usam divisores hairline (`1px solid var(--border-subtle)`). Itens ativos da navegação usam fundo sutil + borda completa (`border-[var(--accent-gold)]/25`) sem filetes laterais.
- **Profundidade executiva:** Cards em repouso usam borda de 1px + highlight superior interno (`inset 0 1px 0 rgba(255,255,255,0.055)` no escuro); sombra suave surge apenas no hover de cards interativos. Cards na mesma linha mantêm altura igual (`h-full`).
- **Componentes Astryx & Acessibilidade:** `Dialog` (`purpose="form"` em formulários), `AlertDialog` global substituindo todos os `window.confirm()`, `CommandPalette` (`Ctrl+K`/`⌘K`), `Selector` pesquisável/adaptativo, `SegmentedControl`, `TabList`, `ProgressBar` com marcos (75%/95% ou 3m), `Switch`, `CheckboxInput`, `DropdownMenu`, `Toast`, `Badge`, `Banner`, `Tooltip` e `Avatar`.
- **Cards clicáveis acessíveis:** Todo `<Card interactive onClick={...}>` possui `role="button"`, `tabIndex={0}`, suporte a `Enter`/`Space` e `aria-label` descritivo.
- **Estados vazios acionáveis (`clarify.md`):** Telas com filtro (ex.: Extrato) diferenciam ausência de registros de busca sem resultados, oferecendo ação direta (*Limpar filtros* vs. *Novo lançamento*).
- **Navegação limpa:** Topbar minimalista (wordmark `AURUM` à esquerda; busca `Ctrl+K`, tema e menu de conta à direita), sidebar desktop com 5 módulos financeiros + `Config`/`Sair` sem duplicidade, e bottom nav mobile espelhando os 5 módulos principais.

---

## 5. Camada de Motion & Atalhos

- **Tokens:** `--m-in: 150ms`, `--m-out: 120ms`, `--m-press: 90ms`, `--m-panel: 200ms`, `--ease-ui: cubic-bezier(0.2, 0.8, 0.2, 1)`, `--ease-enter: cubic-bezier(0.22, 1, 0.36, 1)`.
- **Micro-interações:** Botões sobem `1px` no hover (ponteiro fino) e pressionam `1px` + `scale(0.985)` no clique (`90ms`). Cards interativos elevam `2px`; cards estáticos não se movem; anéis `:focus-visible` aparecem instantaneamente (`transition: none`).
- **Reduced Motion:** `@media (prefers-reduced-motion: reduce)` remove movimentos e preserva contraste, foco e feedback de cor.
- **Atalhos globais (`useHotkeys`):** `N` abre o Lançamento Rápido; `Ctrl+K` / `⌘K` (ou `?`) abre a Paleta de Comandos global.
