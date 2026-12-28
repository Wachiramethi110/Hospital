import crypto from 'node:crypto';
import type { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { messagingApi } from '@line/bot-sdk';
import { z } from 'zod';
import type { AppEnv } from '../config/env.js';
import { readRuntimeStatus } from '../config/runtime-status.js';
import type { DatabaseContext } from '../db/index.js';
import type { AiResponder } from '../domain/ai/gemini.service.js';
import type { HybridBotEngine } from '../domain/bot/hybrid.engine.js';
import { SlidingWindowRateLimiter } from '../domain/guardrails/rate-limiter.js';
import { parseHHMM, toBangkokDateTime } from '../domain/time/bangkok-clock.js';
import { renderPlanToLineMessages } from '../line/flex.builders.js';
import type { LineReplySender } from '../line/line.client.js';

const COOKIE_NAME = 'kalasin_admin_session';
const SESSION_TTL_MS = 24 * 3600 * 1000;

export interface AdminRouteDeps {
  env: AppEnv;
  db: DatabaseContext;
  engine: HybridBotEngine;
  ai: AiResponder;
  lineClient: LineReplySender;
}

function safeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function signSessionToken(username: string, secret: string): string {
  const payload = JSON.stringify({
    u: username,
    exp: Date.now() + SESSION_TTL_MS,
  });
  const encoded = Buffer.from(payload, 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySessionToken(token: string | undefined, secret: string): { username: string } | null {
  if (!token || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) return null;
  const expectedSig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  if (!safeCompare(sig, expectedSig)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      u?: string;
      exp?: number;
    };
    if (!parsed.u || !parsed.exp || Date.now() > parsed.exp) return null;
    return { username: parsed.u };
  } catch {
    return null;
  }
}

const timeHHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Time must be HH:MM');
const dateYYYYMMDD = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD');

const clinicSchema = z.object({
  id: z.string().min(1).max(60).regex(/^[a-z0-9-]+$/),
  code: z.string().min(1).max(20),
  name_th: z.string().min(1).max(200),
  short_name_th: z.string().min(1).max(60),
  category: z.enum(['emergency', 'general', 'smc', 'specialty', 'support']),
  aliases: z.array(z.string().min(1)).default([]),
  building: z.string().default(''),
  phone_ext: z.string().default(''),
  direct_phone: z.string().default(''),
  is_24h: z.boolean().default(false),
  holiday_policy: z.enum(['closed', 'open_24h', 'weekend_hours', 'custom']).default('closed'),
  notes_th: z.string().default(''),
  verified: z.boolean().default(false),
  is_active: z.boolean().default(true),
  sort_order: z.number().int().min(0).max(9999).default(100),
});

const scheduleSlotBaseSchema = z.object({
  day_of_week: z.number().int().min(0).max(7),
  session_label: z.string().max(100).default(''),
  open_time: timeHHMM,
  close_time: timeHHMM,
  last_reg_time: timeHHMM.nullable().optional().default(null),
  is_closed: z.boolean().optional().default(false),
});

const scheduleSlotSchema = scheduleSlotBaseSchema
  .refine((s) => s.is_closed || parseHHMM(s.close_time) > parseHHMM(s.open_time), {
    message: 'เวลาปิดทำการต้องมากกว่าเวลาเปิดทำการ',
  })
  .refine(
    (s) =>
      s.is_closed ||
      !s.last_reg_time ||
      (parseHHMM(s.last_reg_time) >= parseHHMM(s.open_time) &&
        parseHHMM(s.last_reg_time) <= parseHHMM(s.close_time)),
    {
      message: 'เวลาปิดรับบัตรคิวต้องอยู่ระหว่างเวลาเปิดและเวลาปิดทำการ',
    },
  );

const schedulesBodySchema = z.object({
  schedules: z.array(scheduleSlotSchema),
});

const holidaySchema = z.object({
  date: dateYYYYMMDD,
  name_th: z.string().min(1).max(200),
  is_official_holiday: z.boolean().optional().default(true),
  notes_th: z.string().max(300).optional().default(''),
});

const overrideSchema = z
  .object({
    clinic_id: z.string().min(1).nullable().optional().default(null),
    date: dateYYYYMMDD,
    is_closed: z.boolean().default(true),
    open_time: timeHHMM.nullable().optional().default(null),
    close_time: timeHHMM.nullable().optional().default(null),
    last_reg_time: timeHHMM.nullable().optional().default(null),
    reason_th: z.string().min(1).max(250),
  })
  .refine(
    (o) =>
      o.is_closed ||
      (Boolean(o.open_time) &&
        Boolean(o.close_time) &&
        parseHHMM(o.close_time!) > parseHHMM(o.open_time!)),
    {
      message: 'กรณีเปิดเวลาทำการพิเศษ ต้องระบุเวลาเปิดและเวลาปิดที่ถูกต้อง (เวลาปิด > เวลาเปิด)',
    },
  );

const announcementSchema = z
  .object({
    title_th: z.string().min(1).max(200),
    body_th: z.string().min(1).max(1000),
    severity: z.enum(['info', 'warning', 'urgent']).default('info'),
    clinic_id: z.string().min(1).nullable().optional().default(null),
    start_date: dateYYYYMMDD,
    end_date: dateYYYYMMDD,
    is_active: z.boolean().optional().default(true),
  })
  .refine((a) => a.end_date >= a.start_date, {
    message: 'วันที่สิ้นสุดประกาศต้องไม่น้อยกว่าวันที่เริ่มต้น',
  });

const faqSchema = z.object({
  category: z.enum(['hours', 'visiting', 'rights', 'documents', 'contact', 'location', 'general']),
  question_th: z.string().min(2).max(300),
  keywords: z.array(z.string().min(1)).default([]),
  answer_th: z.string().min(2).max(2000),
  related_clinic_id: z.string().min(1).nullable().optional().default(null),
  verified: z.boolean().optional().default(true),
  is_active: z.boolean().optional().default(true),
});

const backupRestoreSchema = z.object({
  version: z.literal(1),
  exported_at: z.string().optional(),
  settings: z.record(z.string(), z.string()).default({}),
  clinics: z.array(
    clinicSchema.extend({
      updated_at: z.string().optional(),
      schedules: z
        .array(
          scheduleSlotBaseSchema
            .extend({ id: z.number().optional(), clinic_id: z.string().optional() })
            .refine((s) => s.is_closed || parseHHMM(s.close_time) > parseHHMM(s.open_time), {
              message: 'เวลาปิดทำการต้องมากกว่าเวลาเปิดทำการ',
            }),
        )
        .default([]),
    }),
  ),
  holidays: z.array(holidaySchema.extend({ updated_at: z.string().optional() })),
  overrides: z
    .array(
      z.object({
        id: z.number().optional(),
        clinic_id: z.string().nullable().optional().default(null),
        date: dateYYYYMMDD,
        is_closed: z.boolean(),
        open_time: timeHHMM.nullable().optional().default(null),
        close_time: timeHHMM.nullable().optional().default(null),
        last_reg_time: timeHHMM.nullable().optional().default(null),
        reason_th: z.string().min(1).max(250),
        created_at: z.string().optional(),
      }),
    )
    .default([]),
  announcements: z
    .array(
      z.object({
        id: z.number().optional(),
        title_th: z.string().min(1).max(200),
        body_th: z.string().min(1).max(1000),
        severity: z.enum(['info', 'warning', 'urgent']).default('info'),
        clinic_id: z.string().nullable().optional().default(null),
        start_date: dateYYYYMMDD,
        end_date: dateYYYYMMDD,
        is_active: z.boolean().optional().default(true),
        updated_at: z.string().optional(),
      }),
    )
    .default([]),
  faqs: z.array(faqSchema.extend({ id: z.number().optional(), updated_at: z.string().optional() })),
});

const simulateSchema = z.object({
  message: z.string().optional(),
  postbackData: z.string().optional(),
  eventType: z.enum(['message', 'postback', 'follow']).optional(),
  simulatedTime: z.string().optional(), // ISO or YYYY-MM-DDTHH:MM (Bangkok)
});

function parseSimulatedDate(raw?: string): Date | undefined {
  if (!raw || !raw.trim()) return undefined;
  const trimmed = raw.trim();
  // If datetime-local format "YYYY-MM-DDTHH:MM" without timezone, interpret as Asia/Bangkok (+07:00)
  const withTz = /(?:Z|[+-]\d{2}:\d{2})$/.test(trimmed)
    ? trimmed
    : trimmed.length === 16
      ? `${trimmed}:00+07:00`
      : `${trimmed}+07:00`;
  const parsed = new Date(withTz);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

export const adminApiPlugin: FastifyPluginAsync<AdminRouteDeps> = async (
  app: FastifyInstance,
  deps: AdminRouteDeps,
) => {
  // Brute-force protection: max 5 failed login attempts per IP per 15 minutes
  const loginFailLimiter = new SlidingWindowRateLimiter(5, 15 * 60_000);
  const failedIpCount = new Map<string, { count: number; lockedUntil: number }>();

  function getClientIp(request: FastifyRequest): string {
    return request.ip || 'unknown';
  }

  function isSameOriginSafe(request: FastifyRequest): boolean {
    if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS') {
      return true;
    }
    const origin = request.headers.origin;
    if (!origin) return true; // non-browser / same-origin clients without Origin header
    const host = request.headers.host;
    if (!host) return false;
    try {
      const originHost = new URL(origin).host.toLowerCase();
      return originHost === host.toLowerCase();
    } catch {
      return false;
    }
  }

  // Public Auth Routes
  app.post('/admin/api/login', async (request, reply) => {
    if (!isSameOriginSafe(request)) {
      return reply.code(403).send({ error: 'Cross-origin request blocked' });
    }

    const ip = getClientIp(request);
    const nowMs = Date.now();
    const lockState = failedIpCount.get(ip);
    if (lockState && nowMs < lockState.lockedUntil) {
      const retrySec = Math.max(1, Math.ceil((lockState.lockedUntil - nowMs) / 1000));
      return reply.code(429).send({
        error: `ลองเข้าสู่ระบบผิดหลายครั้ง กรุณารอ ${Math.ceil(retrySec / 60)} นาทีแล้วลองใหม่`,
        retryAfterSeconds: retrySec,
      });
    }

    const bodySchema = z.object({
      username: z.string().min(1),
      password: z.string().min(1),
    });
    const parsed = bodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'กรุณากรอกชื่อผู้ใช้และรหัสผ่าน' });
    }

    const validUser = safeCompare(parsed.data.username, deps.env.ADMIN_USERNAME);
    const validPass = safeCompare(parsed.data.password, deps.env.ADMIN_PASSWORD);
    if (!validUser || !validPass) {
      const rl = loginFailLimiter.check(ip, nowMs);
      if (!rl.allowed || rl.remaining === 0) {
        failedIpCount.set(ip, { count: 5, lockedUntil: nowMs + 15 * 60_000 });
      }
      if (!rl.allowed) {
        return reply.code(429).send({
          error: 'กรอกรหัสผ่านผิดเกินกำหนด ระบบล็อกชั่วคราว 15 นาทีเพื่อความปลอดภัย',
          retryAfterSeconds: 900,
        });
      }
      return reply.code(401).send({ error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' });
    }

    failedIpCount.delete(ip);
    const token = signSessionToken(parsed.data.username, deps.env.SESSION_SECRET);
    const isHttps =
      deps.env.NODE_ENV === 'production' || request.headers['x-forwarded-proto'] === 'https';
    reply.setCookie(COOKIE_NAME, token, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: isHttps,
      maxAge: Math.floor(SESSION_TTL_MS / 1000),
    });
    return { ok: true, username: parsed.data.username };
  });

  app.post('/admin/api/logout', async (_request, reply) => {
    reply.clearCookie(COOKIE_NAME, { path: '/' });
    return { ok: true };
  });

  app.get('/admin/api/me', async (request) => {
    const token = request.cookies?.[COOKIE_NAME];
    const session = verifySessionToken(token, deps.env.SESSION_SECRET);
    if (!session) return { authenticated: false };
    return { authenticated: true, username: session.username };
  });

  // Auth + CSRF Guard Hook for all protected admin endpoints
  const requireAuth = async (request: FastifyRequest, reply: FastifyReply) => {
    if (!isSameOriginSafe(request)) {
      return reply.code(403).send({ error: 'Forbidden: Cross-origin write blocked (CSRF guard)' });
    }
    const token = request.cookies?.[COOKIE_NAME];
    const session = verifySessionToken(token, deps.env.SESSION_SECRET);
    if (!session) {
      return reply.code(401).send({ error: 'Unauthorized: กรุณาเข้าสู่ระบบผู้ดูแลก่อน' });
    }
  };

  app.register(async (protectedApp) => {
    protectedApp.addHook('preHandler', requireAuth);

    // Overview & Dashboard
    protectedApp.get('/admin/api/overview', async () => {
      const now = toBangkokDateTime();
      const snapshot = deps.engine.scheduleEngine.evaluateHospitalSnapshot(now, now.date, 'NOW');
      const allClinics = deps.db.clinics.listAll(true);
      const allFaqs = deps.db.knowledge.listFaqs(true);
      const analytics = deps.db.analytics.getOverview();
      const recentLogs = deps.db.analytics.listRecentLogs(20);

      return {
        bangkokNow: now,
        hospitalProfile: deps.db.settings.getProfile(),
        runtimeStatus: readRuntimeStatus(),
        status: {
          lineConfigured: deps.lineClient.isConfigured(),
          aiConfigured: deps.ai.isConfigured(),
          aiCircuitBreaker: deps.ai.getCircuitStatus(),
        },
        counts: {
          clinicsTotal: allClinics.length,
          clinicsUnverified: allClinics.filter((c) => !c.verified).length,
          faqsTotal: allFaqs.length,
          faqsUnverified: allFaqs.filter((f) => !f.verified).length,
          openNowCount: snapshot.openNow.length,
          regClosedNowCount: snapshot.registrationClosedNow.length,
          closedNowCount: snapshot.closedNow.length,
          waitingHumanCount: deps.db.handover.countActiveHumanSessions(),
          totalUnreadCount: deps.db.handover.countTotalUnread(),
        },
        liveSnapshot: snapshot,
        analytics,
        recentLogs,
      };
    });

    // 24/7 Runtime Status & 1-Click LINE Webhook Sync
    protectedApp.get('/admin/api/runtime', async () => readRuntimeStatus());

    protectedApp.post('/admin/api/runtime/sync-webhook', async (request, reply) => {
      const schema = z.object({
        publicUrl: z.string().url().optional(),
      });
      const parsed = schema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: 'รูปแบบ URL ไม่ถูกต้อง' });
      }
      if (!deps.env.LINE_CHANNEL_ACCESS_TOKEN.trim()) {
        return reply.code(503).send({ error: 'ยังไม่ได้ตั้งค่า LINE_CHANNEL_ACCESS_TOKEN ใน .env' });
      }

      const rt = readRuntimeStatus();
      const baseUrl = (parsed.data.publicUrl || rt.publicUrl || '').trim().replace(/\/+$/, '');
      if (!baseUrl || !baseUrl.startsWith('https://')) {
        return reply.code(400).send({
          error: 'ไม่พบลิงก์ HTTPS สาธารณะ กรุณาเปิดระบบรัน 24 ชม. หรือระบุ HTTPS URL',
        });
      }

      const endpoint = baseUrl.endsWith('/webhook/line') ? baseUrl : `${baseUrl}/webhook/line`;
      const client = new messagingApi.MessagingApiClient({
        channelAccessToken: deps.env.LINE_CHANNEL_ACCESS_TOKEN.trim(),
      });

      await client.setWebhookEndpoint({ endpoint });
      const verify = await client.testWebhookEndpoint({ endpoint });
      return {
        ok: Boolean(verify.success),
        endpoint,
        verify,
      };
    });

    // Settings
    protectedApp.get('/admin/api/settings', async () => deps.db.settings.getAll());

    protectedApp.put('/admin/api/settings', async (request, reply) => {
      const schema = z.record(z.string(), z.string());
      const parsed = schema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: 'Invalid settings payload' });
      const updated = deps.db.settings.setMany(parsed.data);
      return updated;
    });

    // Clinics CRUD
    protectedApp.get('/admin/api/clinics', async () => deps.db.clinics.listAll(true));

    protectedApp.post('/admin/api/clinics', async (request, reply) => {
      const parsed = clinicSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.flatten() });
      }
      const created = deps.db.clinics.upsertClinic(parsed.data);
      deps.engine.refreshKnowledgeIndex();
      return reply.code(201).send(created);
    });

    protectedApp.put('/admin/api/clinics/:id', async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = clinicSchema.safeParse({ ...(request.body as Record<string, unknown>), id });
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.flatten() });
      }
      const updated = deps.db.clinics.upsertClinic(parsed.data);
      deps.engine.refreshKnowledgeIndex();
      return updated;
    });

    protectedApp.put('/admin/api/clinics/:id/schedules', async (request, reply) => {
      const { id } = request.params as { id: string };
      const clinic = deps.db.clinics.getById(id);
      if (!clinic) return reply.code(404).send({ error: 'Clinic not found' });

      const parsed = schedulesBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.flatten() });
      }
      const updated = deps.db.clinics.replaceSchedules(id, parsed.data.schedules);
      deps.engine.refreshKnowledgeIndex();
      return { clinic_id: id, schedules: updated };
    });

    protectedApp.delete('/admin/api/clinics/:id', async (request, reply) => {
      const { id } = request.params as { id: string };
      const deleted = deps.db.clinics.deleteClinic(id);
      if (!deleted) return reply.code(404).send({ error: 'Clinic not found' });
      deps.engine.refreshKnowledgeIndex();
      return { ok: true };
    });

    protectedApp.patch('/admin/api/clinics/:id/verify', async (request, reply) => {
      const { id } = request.params as { id: string };
      const clinic = deps.db.clinics.getById(id);
      if (!clinic) return reply.code(404).send({ error: 'Clinic not found' });
      const body = (request.body as { verified?: boolean } | undefined) ?? {};
      const nextVerified = typeof body.verified === 'boolean' ? body.verified : !clinic.verified;
      const updated = deps.db.clinics.upsertClinic({
        ...clinic,
        verified: nextVerified,
      });
      return updated;
    });

    protectedApp.post('/admin/api/clinics/verify-all', async () => {
      const nowIso = new Date().toISOString();
      const res = deps.db.client.db
        .prepare('UPDATE clinics SET verified = 1, updated_at = ? WHERE verified = 0')
        .run(nowIso);
      return { ok: true, updatedCount: Number(res.changes) };
    });

    // Holidays CRUD
    protectedApp.get('/admin/api/holidays', async () => deps.db.holidays.listAll());

    protectedApp.post('/admin/api/holidays', async (request, reply) => {
      const parsed = holidaySchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
      const saved = deps.db.holidays.upsert(parsed.data);
      return reply.code(201).send(saved);
    });

    protectedApp.delete('/admin/api/holidays/:date', async (request, reply) => {
      const { date } = request.params as { date: string };
      const deleted = deps.db.holidays.delete(date);
      if (!deleted) return reply.code(404).send({ error: 'Holiday not found' });
      return { ok: true };
    });

    // Special Schedule Overrides CRUD
    protectedApp.get('/admin/api/overrides', async () => deps.db.clinics.listOverrides());

    protectedApp.post('/admin/api/overrides', async (request, reply) => {
      const parsed = overrideSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
      const created = deps.db.clinics.createOverride(parsed.data);
      return reply.code(201).send(created);
    });

    protectedApp.delete('/admin/api/overrides/:id', async (request, reply) => {
      const { id } = request.params as { id: string };
      const deleted = deps.db.clinics.deleteOverride(Number(id));
      if (!deleted) return reply.code(404).send({ error: 'Override not found' });
      return { ok: true };
    });

    // Announcements CRUD
    protectedApp.get('/admin/api/announcements', async () =>
      deps.db.knowledge.listAnnouncements(true),
    );

    protectedApp.post('/admin/api/announcements', async (request, reply) => {
      const parsed = announcementSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
      const created = deps.db.knowledge.createAnnouncement(parsed.data);
      return reply.code(201).send(created);
    });

    protectedApp.put('/admin/api/announcements/:id', async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = announcementSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
      const updated = deps.db.knowledge.updateAnnouncement(Number(id), {
        ...parsed.data,
        clinic_id: parsed.data.clinic_id ?? null,
        is_active: parsed.data.is_active ?? true,
      });
      if (!updated) return reply.code(404).send({ error: 'Announcement not found' });
      return updated;
    });

    protectedApp.delete('/admin/api/announcements/:id', async (request, reply) => {
      const { id } = request.params as { id: string };
      const deleted = deps.db.knowledge.deleteAnnouncement(Number(id));
      if (!deleted) return reply.code(404).send({ error: 'Announcement not found' });
      return { ok: true };
    });

    // FAQs CRUD
    protectedApp.get('/admin/api/faqs', async () => deps.db.knowledge.listFaqs(true));

    protectedApp.post('/admin/api/faqs', async (request, reply) => {
      const parsed = faqSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
      const created = deps.db.knowledge.createFaq(parsed.data);
      deps.engine.refreshKnowledgeIndex();
      return reply.code(201).send(created);
    });

    protectedApp.put('/admin/api/faqs/:id', async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = faqSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
      const updated = deps.db.knowledge.updateFaq(Number(id), {
        ...parsed.data,
        verified: parsed.data.verified ?? true,
        is_active: parsed.data.is_active ?? true,
      });
      if (!updated) return reply.code(404).send({ error: 'FAQ not found' });
      deps.engine.refreshKnowledgeIndex();
      return updated;
    });

    protectedApp.patch('/admin/api/faqs/:id/verify', async (request, reply) => {
      const { id } = request.params as { id: string };
      const faq = deps.db.knowledge.getFaqById(Number(id));
      if (!faq) return reply.code(404).send({ error: 'FAQ not found' });
      const body = (request.body as { verified?: boolean } | undefined) ?? {};
      const nextVerified = typeof body.verified === 'boolean' ? body.verified : !faq.verified;
      const updated = deps.db.knowledge.updateFaq(faq.id, {
        ...faq,
        verified: nextVerified,
      });
      deps.engine.refreshKnowledgeIndex();
      return updated;
    });

    protectedApp.post('/admin/api/faqs/verify-all', async () => {
      const nowIso = new Date().toISOString();
      const res = deps.db.client.db
        .prepare('UPDATE faqs SET verified = 1, updated_at = ? WHERE verified = 0')
        .run(nowIso);
      deps.engine.refreshKnowledgeIndex();
      return { ok: true, updatedCount: Number(res.changes) };
    });

    protectedApp.delete('/admin/api/faqs/:id', async (request, reply) => {
      const { id } = request.params as { id: string };
      const deleted = deps.db.knowledge.deleteFaq(Number(id));
      if (!deleted) return reply.code(404).send({ error: 'FAQ not found' });
      deps.engine.refreshKnowledgeIndex();
      return { ok: true };
    });

    // Unanswered Inbox
    protectedApp.get('/admin/api/unanswered', async () => deps.db.analytics.listUnanswered(100));

    protectedApp.post('/admin/api/unanswered/:id/convert-faq', async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = faqSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

      const faq = deps.db.knowledge.createFaq({
        ...parsed.data,
        verified: true,
        is_active: true,
      });
      deps.db.analytics.markUnansweredResolved(Number(id), faq.id);
      deps.engine.refreshKnowledgeIndex();
      return reply.code(201).send({ ok: true, faq });
    });

    protectedApp.delete('/admin/api/unanswered/:id', async (request, reply) => {
      const { id } = request.params as { id: string };
      const ok = deps.db.analytics.dismissUnanswered(Number(id));
      if (!ok) return reply.code(404).send({ error: 'Log entry not found' });
      return { ok: true };
    });

    // Interactive LINE Bot Simulator (with Time-Travel!)
    protectedApp.post('/admin/api/simulate', async (request, reply) => {
      const parsed = simulateSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

      const nowOverride = parseSimulatedDate(parsed.data.simulatedTime);
      const result = await deps.engine.handleInput({
        channel: 'simulator',
        userId: 'admin-simulator',
        text: parsed.data.message,
        postbackData: parsed.data.postbackData,
        eventType: parsed.data.eventType ?? (parsed.data.postbackData ? 'postback' : 'message'),
        nowOverride,
      });

      const lineMessages = renderPlanToLineMessages(result.plan);
      return {
        stage: result.stage,
        intent: result.intent,
        confidence: result.confidence,
        latencyMs: result.latencyMs,
        isUnanswered: result.isUnanswered,
        suppressReply: result.suppressReply,
        sessionMode: result.sessionMode,
        logId: result.logId,
        simulatedBangkokNow: result.plan.now,
        plan: {
          kind: result.plan.kind,
          plainText: result.plan.plainText,
          quickReplies: result.plan.quickReplies,
          announcements: result.plan.announcements,
        },
        lineMessages: result.suppressReply ? [] : lineMessages,
      };
    });

    // Live Staff Handover Chat API
    const DEFAULT_STAFF_TEMPLATES = [
      {
        id: 'greet',
        label: '👋 ทักทายรับเรื่อง',
        text: 'สวัสดีครับ/ค่ะ เจ้าหน้าที่โรงพยาบาลกาฬสินธุ์ ยินดีให้บริการครับ สอบถามเรื่องใดแจ้งรายละเอียดได้เลยนะครับ',
      },
      {
        id: 'ask-hn',
        label: '🪪 ขอชื่อ/HN เช็คนัด',
        text: 'รบกวนแจ้งชื่อ-นามสกุล (หรือเลข HN) และคลินิกที่นัดตรวจ เพื่อให้เจ้าหน้าที่ช่วยตรวจสอบข้อมูลให้นะครับ',
      },
      {
        id: 'docs',
        label: '📄 เอกสารที่ต้องนำมา',
        text: 'กรุณานำบัตรประชาชนตัวจริง ใบนัดตรวจ และยาเดิมที่รับประทานอยู่ (ถ้ามี) มาติดต่อจุดคัดกรอง อาคารผู้ป่วยนอก ชั้น 1 ครับ',
      },
      {
        id: 'smc',
        label: '🌙 แนะนำนอกเวลา SMC',
        text: 'คลินิกพิเศษเฉพาะทางนอกเวลา (SMC) เปิด จ.–ศ. 16:30–20:30 น. และ ส.–อา. 08:30–12:30 น. (งดวันหยุดนักขัตฤกษ์) สอบถามตารางแพทย์โทร 043-810299 ต่อ 2812 หรือ 095-8897822 ครับ',
      },
      {
        id: 'wait',
        label: '⏳ รอสักครู่ประสานงาน',
        text: 'รับทราบครับ รอสักครู่นะครับ เจ้าหน้าที่กำลังประสานงานตรวจสอบข้อมูลกับแผนกที่เกี่ยวข้องให้ครับ',
      },
      {
        id: 'call',
        label: '📞 แนะนำโทรแผนกโดยตรง',
        text: 'เพื่อความรวดเร็วและข้อมูลที่แม่นยำ แนะนำโทรสอบถามแผนกโดยตรงที่เบอร์กลาง รพ.กาฬสินธุ์ 043-810299 ในวันและเวลาราชการครับ',
      },
      {
        id: 'done',
        label: '✅ ขอบคุณ (จบเคส)',
        text: 'ยินดีให้บริการครับ หากมีข้อสงสัยเพิ่มเติมสามารถทักมาสอบถามได้ตลอด 24 ชม. ขอให้สุขภาพแข็งแรงนะครับ',
      },
    ];

    protectedApp.get('/admin/api/handover/templates', async () => {
      const raw = deps.db.settings.getAll().staff_quick_replies;
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) {
            return { templates: parsed };
          }
        } catch {
          // fallback to defaults
        }
      }
      return { templates: DEFAULT_STAFF_TEMPLATES };
    });

    protectedApp.put('/admin/api/handover/templates', async (request, reply) => {
      const schema = z.object({
        templates: z
          .array(
            z.object({
              id: z.string().min(1).max(40),
              label: z.string().min(1).max(40),
              text: z.string().min(1).max(1000),
            }),
          )
          .max(25),
      });
      const parsed = schema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
      deps.db.settings.setMany({
        staff_quick_replies: JSON.stringify(parsed.data.templates),
      });
      return { ok: true, templates: parsed.data.templates };
    });

    protectedApp.get('/admin/api/handover/sessions', async () => {
      const sessions = deps.db.handover.listSessions(60);
      return {
        waitingCount: deps.db.handover.countActiveHumanSessions(),
        totalUnread: deps.db.handover.countTotalUnread(),
        latestUserMsgId: deps.db.handover.getLatestUserMessageId(),
        lineConfigured: deps.lineClient.isConfigured(),
        sessions,
      };
    });

    protectedApp.get('/admin/api/handover/sessions/:userId/messages', async (request) => {
      const { userId } = request.params as { userId: string };
      const query = request.query as { markRead?: string } | undefined;
      if (query?.markRead === '1' || query?.markRead === 'true') {
        deps.db.handover.markRead(userId);
      }
      const session = deps.db.handover.getSession(userId);
      const messages = deps.db.handover.listMessages(userId, 100);
      return { session, messages };
    });

    protectedApp.post('/admin/api/handover/sessions/:userId/reply', async (request, reply) => {
      const { userId } = request.params as { userId: string };
      const bodySchema = z.object({
        text: z.string().max(1500).optional(),
        clinicId: z.string().min(1).optional(),
        closeAndReturnToBot: z.boolean().optional().default(false),
      });
      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success || (!parsed.data.text?.trim() && !parsed.data.clinicId)) {
        return reply.code(400).send({ error: 'กรุณากรอกข้อความตอบกลับ หรือเลือกคลินิกที่ต้องการส่ง' });
      }
      if (!deps.lineClient.isConfigured()) {
        return reply.code(503).send({ error: 'ยังไม่ได้ตั้งค่า LINE Token ใน .env' });
      }

      const outgoingMessages: ReturnType<typeof renderPlanToLineMessages> = [];
      const loggedParts: string[] = [];

      if (parsed.data.text?.trim()) {
        const cleanText = parsed.data.text.trim();
        outgoingMessages.push({
          type: 'text',
          text: `👩‍⚕️ [เจ้าหน้าที่ รพ.กาฬสินธุ์]\n${cleanText}`,
        });
        loggedParts.push(cleanText);
      }

      if (parsed.data.clinicId) {
        const clinic = deps.db.clinics.getById(parsed.data.clinicId);
        if (!clinic) {
          return reply.code(404).send({ error: 'ไม่พบคลินิกที่เลือก' });
        }
        const now = toBangkokDateTime();
        const clinicResult = deps.engine.scheduleEngine.evaluateClinic(
          clinic,
          now,
          now.date,
          'NOW',
        );
        const announcements = deps.db.knowledge.getActiveAnnouncementsForDate(now.date, clinic.id);
        const profile = deps.db.settings.getProfile();
        const cardMessages = renderPlanToLineMessages({
          kind: 'CLINIC_DETAIL',
          plainText: `${clinic.name_th}: ${clinicResult.statusBadgeTh} — ${clinicResult.reasonTh}`,
          profile,
          now,
          announcements,
          clinicResult,
          dateLabelTh: `ขณะนี้ (${now.time} น.)`,
          quickReplies: [],
        });
        outgoingMessages.push(...cardMessages);
        loggedParts.push(`[ส่งการ์ดข้อมูลคลินิก: ${clinic.short_name_th} — ${clinicResult.statusBadgeTh}]`);
      }

      if (parsed.data.closeAndReturnToBot) {
        outgoingMessages.push({
          type: 'text',
          text: '✅ เจ้าหน้าที่จบการสนทนาแล้วครับ หากต้องการเช็คเวลาเปิด-ปิดหรือข้อมูลคลินิก สามารถพิมพ์ถามบอทได้ตลอด 24 ชม. ครับ',
        });
      }

      await deps.lineClient.pushMessage(userId, outgoingMessages.slice(0, 5));

      const nextMode = parsed.data.closeAndReturnToBot ? 'BOT' : 'HUMAN';
      deps.db.handover.setMode(userId, nextMode, {
        reason: parsed.data.closeAndReturnToBot
          ? 'เจ้าหน้าที่ส่งข้อความและปิดเคสคืนบอท'
          : 'เจ้าหน้าที่กำลังดูแลแชท',
        ttlMinutes: 120,
      });

      const saved = deps.db.handover.appendMessage(userId, 'staff', loggedParts.join('\n'));
      const session = deps.db.handover.getSession(userId);
      return reply.code(201).send({ ok: true, message: saved, session });
    });

    protectedApp.post('/admin/api/handover/sessions/:userId/mode', async (request, reply) => {
      const { userId } = request.params as { userId: string };
      const bodySchema = z.object({
        mode: z.enum(['BOT', 'HUMAN']),
        notifyUser: z.boolean().optional().default(true),
      });
      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid mode' });
      }

      const session = deps.db.handover.setMode(userId, parsed.data.mode, {
        reason:
          parsed.data.mode === 'HUMAN'
            ? 'เจ้าหน้าที่กดรับเรื่องเอง (พักบอท)'
            : 'เจ้าหน้าที่ปิดเคส คืนให้บอทดูแลต่อ',
        ttlMinutes: 120,
      });

      if (parsed.data.notifyUser && deps.lineClient.isConfigured()) {
        const noticeText =
          parsed.data.mode === 'BOT'
            ? '✅ เจ้าหน้าที่จบการสนทนาแล้วครับ ระบบบอทผู้ช่วย รพ.กาฬสินธุ์ กลับมาพร้อมตอบคำถามเวลาเปิด-ปิดและข้อมูลคลินิกให้คุณตลอด 24 ชม. ครับ'
            : '👩‍⚕️ เจ้าหน้าที่รับเรื่องเข้ามาดูแลแชทนี้แล้วครับ บอทจะพักการตอบอัตโนมัติชั่วคราว สามารถพิมพ์คุยกับเจ้าหน้าที่ได้เลยครับ';
        try {
          await deps.lineClient.pushMessage(userId, [{ type: 'text', text: noticeText }]);
          deps.db.handover.appendMessage(userId, 'bot', noticeText);
        } catch {
          // non-fatal if user blocked OA
        }
      }

      return { ok: true, session };
    });

    // Backup, Restore & Database Optimization
    protectedApp.get('/admin/api/db/stats', async () => deps.db.client.getStats());

    protectedApp.post('/admin/api/db/optimize', async (request) => {
      const body = (request.body as { vacuum?: boolean } | undefined) ?? {};
      const report = deps.db.client.optimize({ vacuum: Boolean(body.vacuum) });
      return {
        ok: report.integrityOk && report.foreignKeyViolations === 0,
        report,
        stats: deps.db.client.getStats(),
      };
    });

    protectedApp.get('/admin/api/backup', async (_request, reply) => {
      const payload = deps.db.exportBackup();
      reply.header('Content-Disposition', 'attachment; filename="kalasin-hospital-bot-backup.json"');
      return payload;
    });

    protectedApp.post('/admin/api/restore', async (request, reply) => {
      const parsed = backupRestoreSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'รูปแบบไฟล์สำรองข้อมูลไม่ถูกต้องหรือไม่ผ่านการตรวจสอบโครงสร้าง',
          details: parsed.error.flatten(),
        });
      }
      const data = parsed.data;
      const nowIso = new Date().toISOString();
      deps.db.restoreBackup({
        version: 1,
        exported_at: data.exported_at ?? nowIso,
        settings: data.settings,
        clinics: data.clinics.map((c) => ({
          ...c,
          updated_at: c.updated_at ?? nowIso,
          schedules: c.schedules.map((s, idx) => ({
            id: s.id ?? idx + 1,
            clinic_id: c.id,
            day_of_week: s.day_of_week,
            session_label: s.session_label,
            open_time: s.open_time,
            close_time: s.close_time,
            last_reg_time: s.last_reg_time ?? null,
            is_closed: s.is_closed ?? false,
          })),
        })),
        holidays: data.holidays.map((h) => ({ ...h, updated_at: h.updated_at ?? nowIso })),
        overrides: data.overrides.map((o, idx) => ({
          id: o.id ?? idx + 1,
          clinic_id: o.clinic_id ?? null,
          date: o.date,
          is_closed: o.is_closed,
          open_time: o.open_time ?? null,
          close_time: o.close_time ?? null,
          last_reg_time: o.last_reg_time ?? null,
          reason_th: o.reason_th,
          created_at: o.created_at ?? nowIso,
        })),
        announcements: data.announcements.map((a, idx) => ({
          id: a.id ?? idx + 1,
          title_th: a.title_th,
          body_th: a.body_th,
          severity: a.severity,
          clinic_id: a.clinic_id ?? null,
          start_date: a.start_date,
          end_date: a.end_date,
          is_active: a.is_active ?? true,
          updated_at: a.updated_at ?? nowIso,
        })),
        faqs: data.faqs.map((f, idx) => ({
          id: f.id ?? idx + 1,
          category: f.category,
          question_th: f.question_th,
          keywords: f.keywords,
          answer_th: f.answer_th,
          related_clinic_id: f.related_clinic_id ?? null,
          verified: f.verified ?? false,
          is_active: f.is_active ?? true,
          updated_at: f.updated_at ?? nowIso,
        })),
      });
      deps.engine.refreshKnowledgeIndex();
      return { ok: true };
    });
  });
};
