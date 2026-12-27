import React, {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Compass,
  Lightbulb,
  MousePointerClick,
  X,
} from 'lucide-react';
import { Kbd } from '@astryxdesign/core/Kbd';
import { Button } from '@/components/ui/primitives';
import {
  computeTourCardPosition,
  resolveScreenTour,
  type ScreenTourStep,
  type SpotlightRect,
} from '@/lib/screen-tours';

const SPOTLIGHT_PAD = 8;
const DEFAULT_TOPBAR_HEIGHT = 56;

function getTopbarHeight(): number {
  if (typeof document === 'undefined') return DEFAULT_TOPBAR_HEIGHT;
  const header = document.querySelector<HTMLElement>('header');
  const h = header?.getBoundingClientRect().height;
  return h && h > 0 ? Math.round(h) : DEFAULT_TOPBAR_HEIGHT;
}

function getStepsPresenceKey(steps: ScreenTourStep[]): string {
  return steps.map((s) => (findVisibleTarget(s) ? '1' : '0')).join('');
}

function isArrowInteractiveElement(el: HTMLElement | null): boolean {
  if (!el) return false;
  return Boolean(
    el.closest(
      'input, textarea, select, [contenteditable="true"], [role="tablist"], [role="tab"], [role="radiogroup"], [role="radio"], [role="slider"], [role="menu"], [role="listbox"]'
    )
  );
}

function findVisibleTarget(step: ScreenTourStep | undefined): HTMLElement | null {
  if (!step || typeof document === 'undefined') return null;
  const candidates = [step.selector, step.fallbackSelector].filter(
    (s): s is string => Boolean(s)
  );
  for (const selector of candidates) {
    for (const element of document.querySelectorAll<HTMLElement>(selector)) {
      const rect = element.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0 && getComputedStyle(element).visibility === 'visible') {
        return element;
      }
    }
  }
  return null;
}

function clampSpotlightToViewport(
  raw: DOMRect,
  viewport: { width: number; height: number },
  bottomReserved: number,
  topbarHeight: number
): SpotlightRect | null {
  const top = Math.max(topbarHeight - 2, raw.top - SPOTLIGHT_PAD);
  const bottom = Math.min(viewport.height - bottomReserved, raw.bottom + SPOTLIGHT_PAD);
  const left = Math.max(8, raw.left - SPOTLIGHT_PAD);
  const right = Math.min(viewport.width - 8, raw.right + SPOTLIGHT_PAD);
  if (right <= left || bottom <= top) return null;
  return { top, left, width: right - left, height: bottom - top };
}

export function ScreenTour({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const maskId = useId().replace(/:/g, '');

  const tour = useMemo(
    () => resolveScreenTour(location.pathname, location.search),
    [location.pathname, location.search]
  );

  const [stepIndex, setStepIndex] = useState(0);
  const [domTick, setDomTick] = useState(0);
  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));
  const [spotlight, setSpotlight] = useState<SpotlightRect | null>(null);
  const [cardSize, setCardSize] = useState({ width: 456, height: 340 });

  const cardRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const prevOpenRef = useRef(false);
  const prevPathRef = useRef(location.pathname);
  const prevTourRef = useRef(tour.id);
  const lastScrolledKeyRef = useRef<string | null>(null);
  const presenceKeyRef = useRef('');

  // Reavalia passos opcionais conforme o DOM atual da página
  const activeSteps = useMemo(() => {
    if (!open) return tour.steps;
    // Referencia domTick para reavaliar após renderizações assíncronas (ex.: carregamento de cartões)
    void domTick;
    const filtered = tour.steps.filter((step) => {
      if (!step.optional) return true;
      return findVisibleTarget(step) !== null;
    });
    return filtered.length > 0 ? filtered : tour.steps;
  }, [open, tour.steps, domTick]);

  const safeIndex = Math.min(stepIndex, Math.max(0, activeSteps.length - 1));
  const currentStep = activeSteps[safeIndex];
  const isFirst = safeIndex === 0;
  const isLast = safeIndex >= activeSteps.length - 1;
  const isMobile = viewport.width < 640;

  // Ao abrir, guarda o foco de origem e começa do primeiro passo; ao fechar, restaura o foco
  useEffect(() => {
    if (open && !prevOpenRef.current) {
      const active = document.activeElement;
      triggerRef.current =
        active instanceof HTMLElement && active !== document.body ? active : null;
      lastScrolledKeyRef.current = null;
      presenceKeyRef.current = getStepsPresenceKey(tour.steps);
      setStepIndex(0);
      setDomTick((t) => t + 1);
      prevPathRef.current = location.pathname;
      prevTourRef.current = tour.id;
    } else if (!open && prevOpenRef.current) {
      lastScrolledKeyRef.current = null;
      const toRestore = triggerRef.current;
      triggerRef.current = null;
      if (toRestore && toRestore.isConnected) {
        window.requestAnimationFrame(() => toRestore.focus({ preventScroll: true }));
      }
    }
    prevOpenRef.current = open;
  }, [open, location.pathname, tour.id, tour.steps]);

  // Se o usuário mudar de rota principal, encerra o tour; se mudar de aba na mesma tela, reinicia na nova aba
  useEffect(() => {
    if (!open) {
      prevPathRef.current = location.pathname;
      prevTourRef.current = tour.id;
      return;
    }

    if (location.pathname !== prevPathRef.current) {
      prevPathRef.current = location.pathname;
      prevTourRef.current = tour.id;
      onClose();
      return;
    }

    if (tour.id !== prevTourRef.current) {
      prevTourRef.current = tour.id;
      setStepIndex(0);
      // Aguarda o ciclo de montagem da nova aba antes de medir os elementos [data-tour]
      const raf = window.requestAnimationFrame(() => {
        setDomTick((t) => t + 1);
      });
      const timer = window.setTimeout(() => {
        setDomTick((t) => t + 1);
      }, 90);
      return () => {
        window.cancelAnimationFrame(raf);
        window.clearTimeout(timer);
      };
    }
  }, [open, location.pathname, tour.id, onClose]);

  // Mede o elemento destacado em tempo real
  const measureTarget = useCallback(() => {
    if (!open || !currentStep) {
      setSpotlight(null);
      return;
    }

    const nextViewport = {
      width: window.innerWidth,
      height: window.innerHeight,
    };
    setViewport((prev) =>
      prev.width === nextViewport.width && prev.height === nextViewport.height
        ? prev
        : nextViewport
    );

    const target = findVisibleTarget(currentStep);
    if (!target) {
      setSpotlight(null);
      return;
    }

    const topbarHeight = getTopbarHeight();
    const raw = target.getBoundingClientRect();
    const clamped = clampSpotlightToViewport(
      raw,
      nextViewport,
      nextViewport.width < 640 ? cardSize.height + 24 : 12,
      topbarHeight
    );

    if (!clamped) {
      setSpotlight(null);
      return;
    }
    setSpotlight((prev) => {
      if (
        prev &&
        Math.abs(prev.top - clamped.top) < 1 &&
        Math.abs(prev.left - clamped.left) < 1 &&
        Math.abs(prev.width - clamped.width) < 1 &&
        Math.abs(prev.height - clamped.height) < 1
      ) {
        return prev;
      }
      return clamped;
    });
  }, [open, currentStep, cardSize.height]);

  // Auto-scroll suave até o alvo apenas uma vez por etapa (sem brigar com a rolagem manual)
  useEffect(() => {
    if (!open || !currentStep) return;

    const target = findVisibleTarget(currentStep);
    if (!target) {
      setSpotlight(null);
      return;
    }

    const stepKey = `${tour.id}:${currentStep.id}`;
    if (lastScrolledKeyRef.current !== stepKey) {
      lastScrolledKeyRef.current = stepKey;

      const prefersReducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const behavior: ScrollBehavior = prefersReducedMotion ? 'auto' : 'smooth';

      const topbarHeight = getTopbarHeight();
      const rect = target.getBoundingClientRect();
      const vh = window.innerHeight;
      const mobile = window.innerWidth < 640;
      const bottomSafe = mobile ? cardSize.height + 24 : 96;
      const isOutOfView =
        rect.top < topbarHeight + 8 || rect.bottom > vh - bottomSafe;

      if (isOutOfView) {
        const isTall = rect.height > vh * 0.55;
        if (isTall || mobile) {
          const desiredTop = Math.max(
            0,
            window.scrollY + rect.top - (topbarHeight + 16)
          );
          window.scrollTo({ top: desiredTop, behavior });
        } else {
          target.scrollIntoView({
            behavior,
            block: 'center',
            inline: 'nearest',
          });
        }
      }
    }

    measureTarget();
    const t1 = window.setTimeout(measureTarget, 180);
    const t2 = window.setTimeout(measureTarget, 420);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [open, tour.id, currentStep, safeIndex, domTick, measureTarget, cardSize.height]);

  // Só reavalia etapas opcionais quando a presença real dos alvos mudar no DOM
  useEffect(() => {
    if (!open || typeof MutationObserver === 'undefined') return;
    const main = document.getElementById('main-content');
    if (!main) return;

    let raf = 0;
    const observer = new MutationObserver(() => {
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        const nextKey = getStepsPresenceKey(tour.steps);
        if (nextKey !== presenceKeyRef.current) {
          presenceKeyRef.current = nextKey;
          setDomTick((tick) => tick + 1);
        }
      });
    });
    observer.observe(main, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['hidden', 'open'],
    });
    return () => {
      observer.disconnect();
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, [open, tour.steps]);

  // Encerra o tour automaticamente se outro modal/diálogo (ex.: Alertas, Editar conta) abrir
  useEffect(() => {
    if (!open || typeof MutationObserver === 'undefined') return;

    const hasOtherDialog = () => {
      const dialogs = document.querySelectorAll<HTMLElement>(
        '[role="dialog"], [role="alertdialog"]'
      );
      for (const d of dialogs) {
        if (d === cardRef.current || cardRef.current?.contains(d)) continue;
        const r = d.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) return true;
      }
      return false;
    };

    let hadOther = hasOtherDialog();
    const observer = new MutationObserver(() => {
      const hasNow = hasOtherDialog();
      if (hasNow && !hadOther) {
        onClose();
      }
      hadOther = hasNow;
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['open', 'aria-hidden'],
    });
    return () => observer.disconnect();
  }, [open, onClose]);

  // Observa scroll, resize e mudanças de tamanho do elemento alvo
  useEffect(() => {
    if (!open) return;

    let rafId = 0;
    const scheduleMeasure = () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(measureTarget);
    };

    window.addEventListener('scroll', scheduleMeasure, true);
    window.addEventListener('resize', scheduleMeasure);

    const target = findVisibleTarget(currentStep);
    let resizeObserver: ResizeObserver | null = null;
    if (target && typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(scheduleMeasure);
      resizeObserver.observe(target);
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', scheduleMeasure, true);
      window.removeEventListener('resize', scheduleMeasure);
      resizeObserver?.disconnect();
    };
  }, [open, currentStep, domTick, measureTarget]);

  // Mede o tamanho real do card para posicionamento sem cortes
  useLayoutEffect(() => {
    if (!open || !cardRef.current) return;
    const el = cardRef.current;

    const updateCardSize = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        setCardSize((prev) =>
          Math.abs(prev.width - r.width) < 1 && Math.abs(prev.height - r.height) < 1
            ? prev
            : { width: r.width, height: r.height }
        );
      }
    };

    updateCardSize();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateCardSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, [open, safeIndex, tour.id]);

  // Leva o foco ao card ao abrir, para leitores de tela e navegação por teclado
  useEffect(() => {
    if (open) cardRef.current?.focus({ preventScroll: true });
  }, [open, tour.id]);

  const goPrev = useCallback(() => {
    setStepIndex((idx) => Math.max(0, idx - 1));
  }, []);

  const goNext = useCallback(() => {
    if (safeIndex >= activeSteps.length - 1) {
      onClose();
      return;
    }
    setStepIndex((idx) => Math.min(activeSteps.length - 1, idx + 1));
  }, [safeIndex, activeSteps.length, onClose]);

  const handleGoNextTab = useCallback(() => {
    if (!tour.nextTab) return;
    navigate(tour.nextTab.to);
  }, [navigate, tour.nextTab]);

  // Navegação por teclado: ←, → e Esc (sem conflitar com abas/controles interativos)
  useEffect(() => {
    if (!open) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }

      const activeEl = document.activeElement as HTMLElement | null;
      if (isArrowInteractiveElement(activeEl)) return;
      const focusInsideCard =
        !activeEl ||
        activeEl === document.body ||
        Boolean(cardRef.current?.contains(activeEl));
      if (!focusInsideCard) return;

      if (e.key === 'ArrowRight') {
        e.preventDefault();
        goNext();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goPrev();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, goNext, goPrev, onClose]);

  if (!open || !currentStep || typeof document === 'undefined') {
    return null;
  }

  const topbarHeight = getTopbarHeight();
  const placement = computeTourCardPosition({
    targetRect: spotlight,
    viewport,
    cardSize,
    topOffset: topbarHeight + 8,
  });

  const progressPct = Math.round(((safeIndex + 1) / activeSteps.length) * 100);

  const cardStyle: React.CSSProperties =
    placement.mode === 'bottom-sheet'
      ? {
          left: 12,
          right: 12,
          bottom: 'calc(12px + env(safe-area-inset-bottom))',
          maxHeight: '52dvh',
        }
      : placement.mode === 'centered'
        ? {
            inset: 0,
            margin: 'auto',
            height: 'fit-content',
            maxHeight: 'calc(100dvh - 32px)',
            width: 'min(500px, calc(100vw - 32px))',
          }
        : {
            top: placement.top,
            left: placement.left,
            width: 'min(456px, calc(100vw - 32px))',
            maxHeight: `calc(100dvh - ${topbarHeight + 24}px)`,
          };

  return createPortal(
    <div className="aurum-tour-root" role="presentation">
      {/* Zonas clicáveis fora do destaque (mantêm o elemento destacado livre para interação real) */}
      {spotlight ? (
        <>
          <div
            aria-hidden="true"
            onClick={onClose}
            className="fixed z-[69] left-0 right-0 top-0"
            style={{ height: Math.max(0, spotlight.top) }}
          />
          <div
            aria-hidden="true"
            onClick={onClose}
            className="fixed z-[69] left-0 right-0 bottom-0"
            style={{ top: spotlight.top + spotlight.height }}
          />
          <div
            aria-hidden="true"
            onClick={onClose}
            className="fixed z-[69] left-0"
            style={{
              top: spotlight.top,
              height: spotlight.height,
              width: Math.max(0, spotlight.left),
            }}
          />
          <div
            aria-hidden="true"
            onClick={onClose}
            className="fixed z-[69] right-0"
            style={{
              top: spotlight.top,
              height: spotlight.height,
              left: spotlight.left + spotlight.width,
            }}
          />
        </>
      ) : (
        <div
          aria-hidden="true"
          onClick={onClose}
          className="fixed inset-0 z-[69]"
        />
      )}

      {/* Máscara visual escurecida com recorte arredondado sobre o elemento em foco */}
      <svg
        aria-hidden="true"
        className="fixed inset-0 z-[70] w-full h-full pointer-events-none"
      >
        <defs>
          <mask id={maskId}>
            <rect x="0" y="0" width="100%" height="100%" fill="white" />
            {spotlight && (
              <rect
                x={spotlight.left}
                y={spotlight.top}
                width={spotlight.width}
                height={spotlight.height}
                rx={12}
                ry={12}
                fill="black"
                className="aurum-tour-cutout"
              />
            )}
          </mask>
        </defs>
        <rect
          x="0"
          y="0"
          width="100%"
          height="100%"
          fill="var(--tour-backdrop)"
          mask={`url(#${maskId})`}
        />
      </svg>

      {/* Anel dourado destacando exatamente o bloco apresentado */}
      {spotlight && (
        <div
          aria-hidden="true"
          className="aurum-tour-ring fixed z-[71] pointer-events-none rounded-xl"
          style={{
            top: spotlight.top,
            left: spotlight.left,
            width: spotlight.width,
            height: spotlight.height,
          }}
        />
      )}

      {/* Card didático flutuante (ou bottom-sheet no mobile) */}
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="false"
        tabIndex={-1}
        aria-label={`Apresentação interativa: ${tour.screenName}`}
        className="aurum-tour-card outline-none fixed z-[72] rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-strong)] overflow-y-auto overscroll-contain"
        style={cardStyle}
      >
        {/* Anúncio completo para leitores de tela */}
        <div className="sr-only" aria-live="polite" aria-atomic="true">
          {`${tour.screenName}, passo ${safeIndex + 1} de ${activeSteps.length}. ${currentStep.title}. ${currentStep.summary} Na prática: ${currentStep.tip}${currentStep.tryIt ? ` ${currentStep.tryIt}` : ''}`}
        </div>

        {/* Barra fina de progresso semântica no topo */}
        <div
          role="progressbar"
          aria-label="Progresso da apresentação"
          aria-valuemin={1}
          aria-valuemax={activeSteps.length}
          aria-valuenow={safeIndex + 1}
          className="h-1.5 w-full bg-[var(--bg-surface-elevated)]"
        >
          <div
            className="h-full bg-[var(--accent-gold)] transition-[width] duration-200"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        <div className="p-4 sm:p-6 space-y-3.5 sm:space-y-4">
          {/* Cabeçalho compacto: tela atual + contador + fechar */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--accent-gold-soft)] text-[var(--accent-gold)] text-[13px] font-bold truncate">
                <Compass className="w-4 h-4 shrink-0" />
                <span className="truncate">{tour.screenName}</span>
              </span>
              <span className="text-[13px] font-semibold text-[var(--text-secondary)] num shrink-0">
                Passo {safeIndex + 1} de {activeSteps.length}
              </span>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar apresentação (Esc)"
              className="aurum-btn w-11 h-11 sm:w-9 sm:h-9 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-elevated)] cursor-pointer shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Conteúdo direto e didático */}
          <div className="space-y-2">
            {isFirst && (
              <p className="text-[14px] text-[var(--text-secondary)] leading-relaxed pb-1 border-b border-[var(--border-subtle)]">
                {tour.subtitle}
              </p>
            )}
            <div className="text-xs font-bold uppercase tracking-wider text-[var(--accent-gold)] pt-0.5">
              {currentStep.kicker}
            </div>
            <h2 className="text-lg sm:text-[1.25rem] font-extrabold text-[var(--text-primary)] leading-snug">
              {currentStep.title}
            </h2>
            <p className="text-[15px] text-[var(--text-secondary)] leading-[1.65]">
              {currentStep.summary}
            </p>
          </div>

          {/* Dica prática */}
          <div className="flex items-start gap-2.5 rounded-xl bg-[var(--accent-gold-soft)]/70 border border-[var(--accent-gold)]/20 px-3.5 py-3 text-[14px] text-[var(--text-primary)] leading-[1.6]">
            <Lightbulb className="w-[18px] h-[18px] text-[var(--accent-gold)] shrink-0 mt-0.5" />
            <div>
              <span className="font-bold text-[var(--accent-gold)]">
                Na prática:{' '}
              </span>
              <span className="text-[var(--text-primary)]/90">
                {currentStep.tip}
              </span>
            </div>
          </div>

          {currentStep.tryIt && (
            <div className="flex items-start gap-2 text-[13px] text-[var(--text-secondary)] leading-snug">
              <MousePointerClick className="w-4 h-4 text-[var(--accent-gold)] shrink-0 mt-0.5" />
              <span>{currentStep.tryIt}</span>
            </div>
          )}

          {/* Indicador interativo de passos (clique para saltar) */}
          {activeSteps.length > 1 && (
            <nav
              className="flex items-center gap-0.5 pt-0.5"
              aria-label="Etapas da apresentação"
            >
              {activeSteps.map((step, idx) => {
                const isCurrent = idx === safeIndex;
                return (
                  <button
                    key={step.id}
                    type="button"
                    aria-current={isCurrent ? 'step' : undefined}
                    aria-label={`Ir para passo ${idx + 1} de ${activeSteps.length}: ${step.title}`}
                    title={`${idx + 1}. ${step.title}`}
                    onClick={() => setStepIndex(idx)}
                    className="py-2 px-1 flex items-center cursor-pointer rounded-full focus-visible:outline-2"
                  >
                    <span
                      className={`h-2.5 rounded-full transition-all duration-150 ${
                        isCurrent
                          ? 'w-7 bg-[var(--accent-gold)]'
                          : idx < safeIndex
                            ? 'w-2.5 bg-[var(--accent-gold)]/55 hover:bg-[var(--accent-gold)]'
                            : 'w-2.5 bg-[var(--border-strong)] hover:bg-[var(--text-muted)]'
                      }`}
                    />
                  </button>
                );
              })}
            </nav>
          )}

          {/* Controles de navegação */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-3 border-t border-[var(--border-subtle)]">
            <div className="flex items-center gap-1.5">
              {!isFirst ? (
                <Button size="md" variant="ghost" onClick={goPrev}>
                  <ChevronLeft className="w-4 h-4" /> Anterior
                </Button>
              ) : (
                <Button size="md" variant="ghost" onClick={onClose}>
                  Pular
                </Button>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 ml-auto">
              {isLast && tour.nextTab && (
                <Button size="md" variant="outline" onClick={handleGoNextTab}>
                  <span>{tour.nextTab.label}</span>
                  <ArrowRight className="w-4 h-4" />
                </Button>
              )}

              {isLast ? (
                <Button size="md" onClick={onClose}>
                  <Check className="w-4 h-4" /> Concluir
                </Button>
              ) : (
                <Button size="md" onClick={goNext}>
                  Próximo <ChevronRight className="w-4 h-4" />
                </Button>
              )}
            </div>
          </div>

          {/* Atalho discreto no rodapé desktop */}
          {!isMobile && (
            <div className="flex items-center justify-between text-xs text-[var(--text-muted)] pt-0.5">
              <span className="inline-flex items-center gap-1.5">
                <Kbd keys="ArrowLeft" />
                <Kbd keys="ArrowRight" />
                <span>navegar</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Kbd keys="Escape" />
                <span>sair</span>
              </span>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
