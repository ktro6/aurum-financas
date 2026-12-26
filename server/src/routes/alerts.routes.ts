import type { FastifyInstance } from 'fastify';
import {
  dispatchDueAlertsSchema,
  testDueAlertChannelSchema,
  updateDueAlertsConfigSchema,
} from '@shared/schemas.js';
import type { AppDatabase } from '../db/index.js';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import {
  buildActiveDueAlertsResponse,
  dispatchDueAlerts,
  DueAlertConfigError,
  getStoredDueAlertsConfig,
  saveDueAlertsConfig,
  sendTestDueAlert,
  toDueAlertsConfigView,
  type FetchLike,
} from '../services/alerts.service.js';

export function registerAlertRoutes(
  app: FastifyInstance,
  db: AppDatabase,
  options?: { fetchImpl?: FetchLike }
): void {
  app.get('/api/alerts/active', async (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;
    return buildActiveDueAlertsResponse(db, undefined, {
      userId: user.id,
      includeDeliveries: user.role === 'admin',
    });
  });

  app.get('/api/alerts/config', async (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;
    return {
      config: toDueAlertsConfigView(getStoredDueAlertsConfig(db), {
        isAdmin: user.role === 'admin',
      }),
    };
  });

  app.put('/api/alerts/config', async (request, reply) => {
    const user = requireAdmin(request, reply);
    if (!user) return;

    const parsed = updateDueAlertsConfigSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: parsed.error.issues[0]?.message || 'Configuração inválida.' });
    }

    try {
      const config = saveDueAlertsConfig(db, parsed.data);
      return { config };
    } catch (err) {
      if (err instanceof DueAlertConfigError) {
        return reply.code(400).send({ error: err.message });
      }
      throw err;
    }
  });

  app.post('/api/alerts/test', async (request, reply) => {
    const user = requireAdmin(request, reply);
    if (!user) return;

    const parsed = testDueAlertChannelSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: 'Canal inválido (use telegram, discord ou webhook).' });
    }

    try {
      const delivery = await sendTestDueAlert(db, parsed.data.channel, {
        fetchImpl: options?.fetchImpl,
      });
      if (delivery.status === 'failed') {
        return reply.code(502).send({
          error: delivery.error || 'Falha ao enviar notificação de teste.',
          delivery,
        });
      }
      return { ok: true, delivery };
    } catch (err) {
      if (err instanceof DueAlertConfigError) {
        return reply.code(400).send({ error: err.message });
      }
      throw err;
    }
  });

  app.post('/api/alerts/dispatch', async (request, reply) => {
    const user = requireAdmin(request, reply);
    if (!user) return;

    const parsed = dispatchDueAlertsSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Parâmetros inválidos.' });
    }

    try {
      const result = await dispatchDueAlerts(db, {
        force: parsed.data.force,
        fetchImpl: options?.fetchImpl,
      });
      return { ok: true, ...result };
    } catch (err) {
      if (err instanceof DueAlertConfigError) {
        return reply.code(400).send({ error: err.message });
      }
      throw err;
    }
  });
}
