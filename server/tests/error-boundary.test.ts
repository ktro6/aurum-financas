import { describe, expect, it } from 'vitest';
import {
  buildErrorDiagnosticRecord,
  formatErrorDiagnostics,
} from '@/components/AppErrorBoundary';

describe('AppErrorBoundary diagnostics helpers', () => {
  it('formats a complete diagnostic report with stack and component stack', () => {
    const err = new TypeError('Cannot read properties of undefined');
    const record = buildErrorDiagnosticRecord(
      err,
      '\n    at BrokenWidget (DashboardPage.tsx:42:10)\n    at AppRoutes (App.tsx:88:5)'
    );

    expect(record.name).toBe('TypeError');
    expect(record.message).toBe('Cannot read properties of undefined');
    expect(record.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    const report = formatErrorDiagnostics(record);
    expect(report).toContain('Aurum Finanças — Relatório de Erro de Interface');
    expect(report).toContain('Erro: TypeError: Cannot read properties of undefined');
    expect(report).toContain('Rota: /');
    expect(report).toContain('Stack:');
    expect(report).toContain('Árvore de componentes:');
    expect(report).toContain('BrokenWidget');
  });

  it('truncates excessively long stacks cleanly', () => {
    const err = new Error('Boom');
    err.stack = 'x'.repeat(6000);
    const record = buildErrorDiagnosticRecord(err, 'y'.repeat(6000));

    expect(record.stack.length).toBeLessThan(4100);
    expect(record.stack).toContain('truncado');
    expect(record.componentStack.length).toBeLessThan(4100);
    expect(record.componentStack).toContain('truncado');
  });
});
