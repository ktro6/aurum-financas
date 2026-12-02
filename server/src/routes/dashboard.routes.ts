import type { FastifyInstance } from 'fastify';
import { getCurrentYearMonth } from '@shared/formatters.js';
import type { AppDatabase } from '../db/index.js';
import { requireAuth } from '../middleware/auth.js';
import { buildDashboardData } from '../services/dashboard.service.js';
import { STRICT_YEAR_MONTH_RE } from '../services/recurring.service.js';

export function registerDashboardRoutes(
  app: FastifyInstance,
  db: AppDatabase
): void {
  app.get<{ Querystring: { month?: string } }>(
    '/api/dashboard',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      const rawMonth = request.query.month;
      if (
        rawMonth !== undefined &&
        (typeof rawMonth !== 'string' || !STRICT_YEAR_MONTH_RE.test(rawMonth))
      ) {
        return reply
          .code(400)
          .send({ error: 'Mês inválido (esperado AAAA-MM).' });
      }
      const month = rawMonth || getCurrentYearMonth();
      return buildDashboardData(db, month);
    }
  );
}
