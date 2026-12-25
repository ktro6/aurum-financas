import React from 'react';
import { AlertTriangle, Check, Copy, Home, RefreshCw } from 'lucide-react';

export const ERROR_LOG_STORAGE_KEY = 'aurum_ui_error_log_v1';
const MAX_STORED_ERRORS = 5;
const MAX_STACK_LENGTH = 4000;

export interface ErrorDiagnosticRecord {
  timestamp: string;
  route: string;
  name: string;
  message: string;
  stack: string;
  componentStack: string;
  userAgent: string;
  viewport: string;
}

function truncateText(value: string | undefined | null, maxLength: number): string {
  if (!value) return '';
  const trimmed = value.trim();
  if (trimmed.length <= maxLength) return trimmed;
  return `${trimmed.slice(0, maxLength)}\n… (truncado)`;
}

export function buildErrorDiagnosticRecord(
  error: Error | null,
  componentStack?: string | null
): ErrorDiagnosticRecord {
  const hasWindow = typeof window !== 'undefined';
  const route = hasWindow
    ? `${window.location.pathname}${window.location.search}`
    : '/';
  const userAgent =
    typeof navigator !== 'undefined' && navigator.userAgent
      ? navigator.userAgent
      : 'desconhecido';
  const viewport = hasWindow
    ? `${window.innerWidth}x${window.innerHeight}`
    : 'desconhecido';

  return {
    timestamp: new Date().toISOString(),
    route,
    name: error?.name || 'Error',
    message: error?.message || 'Erro desconhecido ao renderizar a interface.',
    stack: truncateText(error?.stack, MAX_STACK_LENGTH),
    componentStack: truncateText(componentStack, MAX_STACK_LENGTH),
    userAgent,
    viewport,
  };
}

export function formatErrorDiagnostics(record: ErrorDiagnosticRecord): string {
  const lines = [
    'Aurum Finanças — Relatório de Erro de Interface',
    `Data/Hora: ${record.timestamp}`,
    `Rota: ${record.route}`,
    `Erro: ${record.name}: ${record.message}`,
    `Viewport: ${record.viewport}`,
    `Navegador: ${record.userAgent}`,
  ];

  if (record.stack) {
    lines.push('', 'Stack:', record.stack);
  }

  if (record.componentStack) {
    lines.push('', 'Árvore de componentes:', record.componentStack);
  }

  return lines.join('\n');
}

export function persistErrorDiagnostic(record: ErrorDiagnosticRecord): void {
  if (typeof window === 'undefined') return;
  try {
    const raw = window.sessionStorage.getItem(ERROR_LOG_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    const existing: ErrorDiagnosticRecord[] = Array.isArray(parsed) ? parsed : [];
    const next = [record, ...existing].slice(0, MAX_STORED_ERRORS);
    window.sessionStorage.setItem(ERROR_LOG_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignora falhas de storage (modo privado / cota)
  }
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Continua para o fallback compatível com HTTP em LAN
    }
  }

  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

interface AppErrorBoundaryProps {
  children: React.ReactNode;
  onGoHome?: () => void;
  onReload?: () => void;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  diagnostic: ErrorDiagnosticRecord | null;
  copyState: 'idle' | 'copied' | 'failed';
}

export class AppErrorBoundary extends React.Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  private copyResetTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(props: AppErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      diagnostic: null,
      copyState: 'idle',
    };
  }

  static getDerivedStateFromError(error: Error): Partial<AppErrorBoundaryState> {
    return {
      hasError: true,
      diagnostic: buildErrorDiagnosticRecord(error),
      copyState: 'idle',
    };
  }

  override componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    const diagnostic = buildErrorDiagnosticRecord(error, errorInfo.componentStack);
    this.setState({ diagnostic });
    persistErrorDiagnostic(diagnostic);
    console.error('[Aurum][ErrorBoundary] Falha ao renderizar tela:', {
      timestamp: diagnostic.timestamp,
      route: diagnostic.route,
      name: diagnostic.name,
      message: diagnostic.message,
      stack: diagnostic.stack,
      componentStack: diagnostic.componentStack,
    });
  }

  override componentWillUnmount(): void {
    if (this.copyResetTimer) {
      clearTimeout(this.copyResetTimer);
      this.copyResetTimer = null;
    }
  }

  private handleReload = (): void => {
    if (this.props.onReload) {
      this.props.onReload();
      return;
    }
    window.location.reload();
  };

  private handleGoHome = (): void => {
    this.setState({ hasError: false, diagnostic: null, copyState: 'idle' });
    if (this.props.onGoHome) {
      this.props.onGoHome();
      return;
    }
    window.location.assign('/');
  };

  private handleCopyDiagnostics = async (): Promise<void> => {
    const diagnostic =
      this.state.diagnostic ?? buildErrorDiagnosticRecord(null);
    const report = formatErrorDiagnostics(diagnostic);
    const copied = await copyTextToClipboard(report);

    this.setState({ copyState: copied ? 'copied' : 'failed' });
    if (this.copyResetTimer) {
      clearTimeout(this.copyResetTimer);
    }
    this.copyResetTimer = setTimeout(() => {
      this.setState({ copyState: 'idle' });
    }, 3000);
  };

  override render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const diagnostic =
      this.state.diagnostic ?? buildErrorDiagnosticRecord(null);
    const reportText = formatErrorDiagnostics(diagnostic);

    return (
      <main
        role="alert"
        aria-live="assertive"
        className="min-h-screen aurum-canvas flex items-center justify-center p-4 sm:p-6"
      >
        <section className="w-full max-w-xl rounded-xl aurum-surface p-5 sm:p-6 space-y-5">
          <header className="flex items-start gap-3.5">
            <span
              aria-hidden="true"
              className="w-10 h-10 rounded-lg flex items-center justify-center shrink-0 bg-[var(--accent-danger-soft)] text-[var(--accent-danger)]"
            >
              <AlertTriangle className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h1 className="text-lg font-bold text-[var(--text-primary)]">
                Algo inesperado aconteceu ao renderizar esta tela.
              </h1>
              <p className="text-sm text-[var(--text-secondary)] mt-1">
                O erro foi registrado localmente para diagnóstico. Você pode voltar
                para a tela inicial, recarregar o aplicativo ou copiar os detalhes
                técnicos.
              </p>
            </div>
          </header>

          <div className="rounded-lg aurum-surface-elevated px-3.5 py-3 text-xs space-y-1">
            <p className="font-semibold text-[var(--text-primary)] break-words">
              {diagnostic.name}: {diagnostic.message}
            </p>
            <p className="text-[var(--text-muted)] num break-all">
              Rota: {diagnostic.route} · {diagnostic.timestamp}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row flex-wrap gap-2.5">
            <button
              type="button"
              onClick={this.handleGoHome}
              className="aurum-btn inline-flex items-center justify-center gap-2 min-h-10 px-4 py-2 rounded-lg bg-[var(--accent-gold)] hover:bg-[var(--accent-gold-hover)] text-[var(--accent-gold-fg)] font-semibold text-sm cursor-pointer"
            >
              <Home className="w-4 h-4" />
              Voltar para o início
            </button>

            <button
              type="button"
              onClick={this.handleReload}
              className="aurum-btn inline-flex items-center justify-center gap-2 min-h-10 px-4 py-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-elevated)] text-[var(--text-primary)] font-semibold text-sm cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              Recarregar aplicativo
            </button>

            <button
              type="button"
              onClick={() => void this.handleCopyDiagnostics()}
              className="aurum-btn inline-flex items-center justify-center gap-2 min-h-10 px-4 py-2 rounded-lg border border-[var(--border-subtle)] bg-transparent hover:bg-[var(--bg-surface-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] font-semibold text-sm cursor-pointer"
            >
              {this.state.copyState === 'copied' ? (
                <>
                  <Check className="w-4 h-4 text-[var(--accent-emerald)]" />
                  Detalhes copiados
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4" />
                  {this.state.copyState === 'failed'
                    ? 'Falha ao copiar'
                    : 'Copiar detalhes técnicos'}
                </>
              )}
            </button>
          </div>

          <details className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
            <summary className="cursor-pointer select-none px-3.5 py-2.5 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
              Ver detalhes técnicos
            </summary>
            <pre className="px-3.5 pb-3.5 pt-1 text-[11px] leading-relaxed text-[var(--text-secondary)] overflow-x-auto max-h-60 whitespace-pre-wrap break-words border-t border-[var(--border-subtle)]">
              {reportText}
            </pre>
          </details>
        </section>
      </main>
    );
  }
}
