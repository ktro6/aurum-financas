import React, { useEffect, useMemo, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeftRight,
  Bell,
  Calculator,
  ChevronDown,
  Compass,
  Database,
  Home,
  LogOut,
  Moon,
  Plus,
  Search,
  Settings,
  Sun,
  Target,
  Upload,
  Users,
  Wallet,
} from 'lucide-react';
import { Avatar } from '@astryxdesign/core/Avatar';
import { DropdownMenu, type DropdownMenuOption } from '@astryxdesign/core/DropdownMenu';
import { Kbd } from '@astryxdesign/core/Kbd';
import { Tooltip } from '@astryxdesign/core/Tooltip';
import { useHotkeys } from '@astryxdesign/core/hooks';
import { useAuth } from '@/lib/auth';
import { useTheme } from '@/lib/theme';
import { cn } from '@/components/ui/primitives';
import { AurumLogo } from '@/components/layout/AurumLogo';
import { DueAlertsBell } from '@/components/layout/DueAlertsBell';
import { GlobalCommandPalette } from '@/components/layout/GlobalCommandPalette';
import { ScreenTour } from '@/components/layout/ScreenTour';

export { AurumLogo };

const NAV_ITEMS = [
  { to: '/', label: 'Home', hint: 'Visão Geral Financeira', icon: Home, end: true },
  { to: '/carteira', label: 'Carteira', hint: 'Contas, Cartões e Faturas', icon: Wallet },
  { to: '/lancamentos', label: 'Extrato', hint: 'Lançamentos, Recorrências e Parcelas', icon: ArrowLeftRight },
  { to: '/orcamento', label: 'Orçamento', hint: 'Tetos Mensais e Categorias', icon: Calculator },
  { to: '/metas', label: 'Metas', hint: 'Metas e Caixinhas', icon: Target },
];

export function AppShell({
  children,
  onQuickAdd,
  isModalOpen = false,
  refreshKey = 0,
}: {
  children: React.ReactNode;
  onQuickAdd: () => void;
  isModalOpen?: boolean;
  refreshKey?: number;
}) {
  const { user, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const isDebtTab = pathname === '/carteira' && new URLSearchParams(search).get('tab') === 'compromissos';
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);

  useEffect(() => {
    if (isModalOpen) {
      setTourOpen(false);
    }
  }, [isModalOpen]);

  const handleLogout = async () => {
    setTourOpen(false);
    await logout();
    navigate('/login');
  };

  const handleQuickAdd = () => {
    setTourOpen(false);
    onQuickAdd();
  };

  // Atalhos globais gerenciados pelo Astryx useHotkeys (seguros contra inputs/modais)
  useHotkeys([
    {
      keys: 'mod+k',
      allowInInputs: true,
      onPress: () => {
        setTourOpen(false);
        setPaletteOpen((prev) => !prev);
      },
    },
    {
      keys: 'n',
      isDisabled: isModalOpen || paletteOpen || tourOpen,
      onPress: handleQuickAdd,
    },
    {
      keys: '?',
      isDisabled: isModalOpen || paletteOpen,
      onPress: () => setTourOpen((prev) => !prev),
    },
  ]);

  const userMenuItems = useMemo<DropdownMenuOption[]>(
    () => [
      {
        id: 'import',
        label: 'Importar CSV / OFX',
        description: 'Extratos bancários e faturas',
        icon: <Upload className="w-4 h-4" />,
        onClick: () => navigate('/ferramentas?tab=importar'),
      },
      {
        id: 'backup',
        label: 'Backup & Exportação',
        description: 'SQLite (.db), JSON e CSV',
        icon: <Database className="w-4 h-4" />,
        onClick: () => navigate('/ferramentas?tab=backup'),
      },
      {
        id: 'account',
        label: 'Conta & Família',
        description: user?.email,
        icon: <Users className="w-4 h-4" />,
        onClick: () => navigate('/ferramentas?tab=usuarios'),
      },
      {
        id: 'alerts',
        label: 'Alertas de Vencimento',
        description: 'Lembretes, Telegram, Discord e Webhook',
        icon: <Bell className="w-4 h-4" />,
        onClick: () => navigate('/ferramentas?tab=alertas'),
      },
      { type: 'divider' },
      {
        id: 'screen-tour',
        label: 'Apresentar esta tela',
        description: 'Guia interativo da tela atual',
        icon: <Compass className="w-4 h-4 text-[var(--accent-gold)]" />,
        endContent: <Kbd keys="?" />,
        onClick: () => setTourOpen(true),
      },
      {
        id: 'palette',
        label: 'Paleta de comandos',
        icon: <Search className="w-4 h-4" />,
        endContent: <Kbd keys="mod+k" />,
        onClick: () => {
          setTourOpen(false);
          setPaletteOpen(true);
        },
      },
      {
        id: 'theme',
        label: theme === 'dark' ? 'Modo Claro' : 'Modo Escuro',
        icon:
          theme === 'dark' ? (
            <Sun className="w-4 h-4" />
          ) : (
            <Moon className="w-4 h-4" />
          ),
        onClick: toggleTheme,
      },
      { type: 'divider' },
      {
        id: 'logout',
        label: 'Sair da conta',
        icon: <LogOut className="w-4 h-4" />,
        variant: 'destructive',
        onClick: () => {
          void handleLogout();
        },
      },
    ],
    [navigate, theme, toggleTheme, user?.email]
  );

  return (
    <div className="min-h-screen flex flex-col aurum-canvas">
      <a className="skip-link" href="#main-content">
        Pular para o conteúdo
      </a>

      {/* Topbar minimalista — logo à esquerda, controles compactos à direita */}
      <header className="sticky top-0 z-30 h-14 aurum-shell border-b border-[var(--border-subtle)] px-4 md:px-6 flex items-center justify-between gap-4">
        <NavLink to="/" className="shrink-0 rounded-md">
          <AurumLogo />
        </NavLink>

        <div className="flex items-center gap-1.5 sm:gap-2">
          <DueAlertsBell refreshKey={refreshKey} />

          {/* Atalho de apresentação interativa e didática da tela atual (tecla ?) */}
          <Tooltip
            content={
              <span className="inline-flex items-center gap-2">
                <span>Apresentar esta tela</span>
                <Kbd keys="?" />
              </span>
            }
            placement="below"
          >
            <button
              type="button"
              onClick={() => {
                setPaletteOpen(false);
                setTourOpen((prev) => !prev);
              }}
              aria-pressed={tourOpen}
              aria-label="Apresentação interativa desta tela (atalho ?)"
              className={cn(
                'aurum-btn w-10 h-10 sm:w-9 sm:h-9 rounded-lg flex items-center justify-center cursor-pointer',
                tourOpen
                  ? 'bg-[var(--accent-gold-soft)] text-[var(--accent-gold)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--accent-gold)] hover:bg-[var(--bg-surface)]'
              )}
            >
              <Compass className="w-[19px] h-[19px]" />
            </button>
          </Tooltip>

          {/* Acesso discreto à Paleta de Comandos (atalho Ctrl+K / ⌘K) */}
          <Tooltip
            content={
              <span className="inline-flex items-center gap-2">
                <span>Paleta de comandos</span>
                <Kbd keys="mod+k" />
              </span>
            }
            placement="below"
          >
            <button
              type="button"
              onClick={() => {
                setTourOpen(false);
                setPaletteOpen(true);
              }}
              className="aurum-btn w-10 h-10 sm:w-9 sm:h-9 rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--accent-gold)] hover:bg-[var(--bg-surface)] cursor-pointer"
              aria-label="Abrir paleta de comandos (Ctrl+K)"
            >
              <Search className="w-[18px] h-[18px]" />
            </button>
          </Tooltip>

          <Tooltip
            content={
              theme === 'dark'
                ? 'Alternar para Modo Claro'
                : 'Alternar para Modo Escuro'
            }
            placement="below"
          >
            <button
              type="button"
              onClick={toggleTheme}
              className="aurum-btn w-10 h-10 sm:w-9 sm:h-9 rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--accent-gold)] hover:bg-[var(--bg-surface)] cursor-pointer"
              aria-label={
                theme === 'dark' ? 'Ativar modo claro' : 'Ativar modo escuro'
              }
            >
              {theme === 'dark' ? (
                <Sun className="w-[19px] h-[19px]" />
              ) : (
                <Moon className="w-[19px] h-[19px]" />
              )}
            </button>
          </Tooltip>

          {/* Menu do usuário via Astryx DropdownMenu + Avatar */}
          <DropdownMenu
            items={userMenuItems}
            placement="below"
            alignment="end"
            presentation="adaptive"
            menuWidth={240}
            renderTrigger={(triggerProps) => (
              <button
                {...triggerProps}
                type="button"
                className="aurum-btn inline-flex items-center gap-2 h-10 sm:h-9 px-2 sm:px-2.5 rounded-lg text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] cursor-pointer"
                aria-label={`Menu da conta de ${user?.name || 'usuário'}`}
              >
                <Avatar
                  name={user?.name || 'Usuário'}
                  size="sm"
                  tooltip={false}
                />
                <span className="hidden sm:inline max-w-[120px] truncate">
                  {user?.name}
                </span>
                <ChevronDown className="hidden sm:inline w-3.5 h-3.5 opacity-70" />
              </button>
            )}
          />
        </div>
      </header>

      {/* Corpo: Slim Sidebar esquerda + Conteúdo principal */}
      <div className="flex-1 flex min-h-0">
        <aside className="hidden md:flex flex-col justify-between w-[88px] shrink-0 aurum-shell border-r border-[var(--border-subtle)] py-5 px-2 sticky top-14 h-[calc(100vh-3.5rem)]">
          <nav className="flex flex-col items-center gap-2" aria-label="Menu principal">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <Tooltip key={item.to} content={item.hint} placement="end">
                  <NavLink
                    to={item.to}
                    end={item.end}
                    className={({ isActive }) =>
                      cn(
                        'w-full flex flex-col items-center justify-center gap-1.5 py-2.5 px-1 rounded-lg border text-[11px] font-medium text-center transition-colors duration-150',
                        isActive
                          ? 'text-[var(--accent-gold)] bg-[var(--accent-gold-soft)] border-[var(--accent-gold)]/25 font-semibold'
                          : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)]'
                      )
                    }
                  >
                    <Icon className="w-[19px] h-[19px]" strokeWidth={1.85} />
                    <span className="leading-none">{item.label}</span>
                  </NavLink>
                </Tooltip>
              );
            })}
          </nav>

          <div className="flex flex-col items-center gap-2 pt-4 border-t border-[var(--border-subtle)]">
            <Tooltip content="Ferramentas: Importar CSV/OFX, Backup, Alertas & Conta" placement="end">
              <NavLink
                to="/ferramentas"
                className={({ isActive }) =>
                  cn(
                    'w-full flex flex-col items-center justify-center gap-1.5 py-2.5 px-1 rounded-lg border text-[11px] font-medium text-center transition-colors duration-150',
                    isActive
                      ? 'text-[var(--accent-gold)] bg-[var(--accent-gold-soft)] border-[var(--accent-gold)]/25 font-semibold'
                      : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)]'
                  )
                }
              >
                <Settings className="w-[18px] h-[18px]" strokeWidth={1.85} />
                <span className="leading-none">Config</span>
              </NavLink>
            </Tooltip>
            <Tooltip content="Encerrar sessão" placement="end">
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="w-full flex flex-col items-center gap-1.5 py-2 px-1 rounded-lg text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--accent-gold)] hover:bg-[var(--bg-surface)] transition-colors duration-150 cursor-pointer"
              >
                <LogOut
                  className="w-[19px] h-[19px] text-[var(--accent-gold)]"
                  strokeWidth={1.85}
                />
                <span className="leading-none">Sair</span>
              </button>
            </Tooltip>
          </div>
        </aside>

        <main
          id="main-content"
          className="flex-1 min-w-0 px-3.5 sm:px-6 lg:px-10 py-4 sm:py-6 pb-36 md:pb-12 max-w-[1320px] mx-auto w-full"
        >
          {children}
        </main>
      </div>

      {/* Botão Flutuante (+) com Tooltip Astryx */}
      <Tooltip
        content={
          <span className="inline-flex items-center gap-2">
            <span>Novo lançamento rápido</span>
            <Kbd keys="N" />
          </span>
        }
        placement="start"
      >
        <button
          type="button"
          data-tour="global-quick-add"
          onClick={handleQuickAdd}
          aria-label="Novo lançamento rápido (atalho N)"
          className={cn("aurum-btn fixed z-40 right-4 sm:right-6 bottom-[calc(4.85rem+env(safe-area-inset-bottom))] md:bottom-7 w-14 h-14 rounded-full bg-[var(--accent-gold)] hover:bg-[var(--accent-gold-hover)] text-[var(--accent-gold-fg)] shadow-[0_12px_28px_-6px_rgba(0,0,0,0.6)] ring-2 ring-[var(--bg-canvas)] items-center justify-center cursor-pointer", isDebtTab ? "hidden md:flex" : "flex")}
        >
          <Plus className="w-6 h-6 stroke-[2.6]" />
        </button>
      </Tooltip>

      {/* Bottom Navigation Bar (Mobile / PWA) */}
      <nav
        className="md:hidden fixed bottom-0 inset-x-0 z-30 min-h-[64px] pb-[env(safe-area-inset-bottom)] bg-[var(--bg-shell)]/95 backdrop-blur-md border-t border-[var(--border-subtle)] grid grid-cols-5 px-1"
        aria-label="Navegação mobile"
      >
        {NAV_ITEMS.slice(0, 5).map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                cn(
                  'flex flex-col items-center justify-center gap-1 py-2 my-1 mx-0.5 rounded-lg text-[11px] font-medium transition-colors min-h-[44px]',
                  isActive
                    ? 'text-[var(--accent-gold)] bg-[var(--accent-gold-soft)] font-semibold'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                )
              }
            >
              <Icon className="w-5 h-5" strokeWidth={1.9} />
              <span className="truncate leading-none">{item.label}</span>
            </NavLink>
          );
        })}
      </nav>

      {/* Paleta Global de Comandos (Astryx CommandPalette) */}
      <GlobalCommandPalette
        open={paletteOpen}
        onOpenChange={(next) => {
          if (next) setTourOpen(false);
          setPaletteOpen(next);
        }}
        onQuickAdd={handleQuickAdd}
        onStartTour={() => setTourOpen(true)}
        onLogout={() => void handleLogout()}
      />

      {/* Apresentação interativa e didática da tela atual */}
      <ScreenTour open={tourOpen} onClose={() => setTourOpen(false)} />
    </div>
  );
}
