import { BadRequestException, ForbiddenException, NotFoundException, ConflictException } from '@nestjs/common';
import { CreatifyService } from '../creatify.service';
import { CreatifyJobStatus, mapProviderStatus } from '../enums/creatify-status.enum';

/* ── Repo in-memory + QueryBuilder minimal ─────────────────────────────────── */

const COL: Record<string, string> = {
  created_at: 'createdAt',
  updated_at: 'updatedAt',
  lot_id: 'lotId',
  sale_id: 'saleId',
  created_by: 'createdBy',
  creatify_job_id: 'creatifyJobId',
  status: 'status',
};
function rowVal(row: any, colExpr: string): any {
  const key = colExpr.replace('j.', '').trim();
  return row[COL[key] ?? key];
}
function makeQB(rows: any[]) {
  const preds: ((r: any) => boolean)[] = [];
  const add = (cond: string, params: any) => {
    if (/IN \(:\.\.\./.test(cond)) {
      const col = cond.split('IN')[0];
      const p = cond.match(/:\.\.\.(\w+)/)![1];
      preds.push((r) => (params[p] || []).includes(rowVal(r, col)));
    } else if (/IS NOT NULL/.test(cond)) {
      const col = cond.split('IS NOT NULL')[0];
      preds.push((r) => rowVal(r, col) !== null && rowVal(r, col) !== undefined);
    } else if (/>=/.test(cond)) {
      const col = cond.split('>=')[0];
      const p = cond.match(/:(\w+)/)![1];
      preds.push((r) => new Date(rowVal(r, col)).getTime() >= new Date(params[p]).getTime());
    } else if (/=/.test(cond)) {
      const col = cond.split('=')[0];
      const p = cond.match(/:(\w+)/)![1];
      preds.push((r) => String(rowVal(r, col)) === String(params[p]));
    }
  };
  const qb: any = {
    where: (c: string, p: any) => (add(c, p), qb),
    andWhere: (c: string, p: any) => (add(c, p), qb),
    orderBy: () => qb,
    limit: () => qb,
    getCount: async () => rows.filter((r) => preds.every((f) => f(r))).length,
    getMany: async () => rows.filter((r) => preds.every((f) => f(r))),
  };
  return qb;
}
function makeRepo() {
  const rows: any[] = [];
  return {
    rows,
    create: (x: any) => ({ ...x }),
    save: async (x: any) => {
      if (!x.id) x.id = 'job-' + (rows.length + 1);
      if (!x.createdAt) x.createdAt = new Date();
      x.updatedAt = new Date();
      const i = rows.findIndex((r) => r.id === x.id);
      if (i >= 0) rows[i] = x;
      else rows.push(x);
      return x;
    },
    findOne: async ({ where }: any) =>
      rows.find((r) => Object.entries(where).every(([k, v]) => r[k] === v)) || null,
    delete: async ({ id }: any) => {
      const i = rows.findIndex((r) => r.id === id);
      if (i >= 0) rows.splice(i, 1);
      return { affected: 1 };
    },
    createQueryBuilder: () => makeQB(rows),
  } as any;
}

/* ── Fixtures ──────────────────────────────────────────────────────────────── */

function makeConfig(over: Partial<any> = {}) {
  return {
    enabled: true,
    hasCredentials: true,
    apiUrl: 'https://api.creatify.ai/api',
    arabicLanguageToken: 'arabic',
    arabicVoiceId: '',
    arabicAccentMatch: /arab/i,
    frontendBaseUrl: 'https://www.mazadtn.com',
    webhookUrl: '',
    maxDailyJobs: 20,
    maxConcurrentJobs: 3,
    summarySafe: () => ({ enabled: true, languagePolicy: 'ARABIC_ONLY' }),
    ...over,
  };
}

function makeClient(over: Partial<any> = {}) {
  return {
    createLink: jest.fn(async () => ({ id: 'link-1' })),
    createLinkToVideo: jest.fn(async () => ({ id: 'cf-1', status: 'in_queue', progress: '0' })),
    getLinkToVideo: jest.fn(async () => ({ id: 'cf-1', status: 'done', progress: '1', video_output: 'https://s3/out.mp4', credits_used: 7 })),
    getVoices: jest.fn(async () => [{ name: 'Layla', accents: [{ id: 'acc-ar', accent_name: 'Arabic' }] }]),
    getRemainingCredits: jest.fn(async () => ({ remaining_credits: 100 })),
    ...over,
  };
}

const LOT = {
  id: '11111111-1111-1111-1111-111111111111',
  slug: 'jcb-tlt35-xyz',
  title: 'حفارة JCB TLT35',
  reference: 'V200MD',
  starting_price: 15000,
  currency: 'TND',
  sale_id: '22222222-2222-2222-2222-222222222222',
  location_city: 'صفاقس',
  category_name: 'معدات',
};

function makeDataSource(lot: any = LOT, sale: any = null) {
  return {
    query: jest.fn(async (sql: string, params: any[]) => {
      if (/FROM mazadtn\.lots/.test(sql)) return lot && params[0] === lot.id ? [lot] : [];
      if (/FROM mazadtn\.sales/.test(sql)) return sale && params[0] === sale.id ? [sale] : [];
      return [];
    }),
  } as any;
}

function build(over: { config?: any; client?: any; ds?: any; repo?: any } = {}) {
  const config = over.config ?? makeConfig();
  const client = over.client ?? makeClient();
  const ds = over.ds ?? makeDataSource();
  const repo = over.repo ?? makeRepo();
  const svc = new CreatifyService(config as any, client as any, ds as any, repo as any, undefined);
  return { svc, config, client, ds, repo };
}

const ACTOR = { id: 'u1', email: 'admin@mazadtn.tn' };

/* ── Tests ─────────────────────────────────────────────────────────────────── */

describe('CreatifyService — enum mapping', () => {
  it('mappe les statuts provider', () => {
    expect(mapProviderStatus('done')).toBe(CreatifyJobStatus.COMPLETED);
    expect(mapProviderStatus('failed')).toBe(CreatifyJobStatus.FAILED);
    expect(mapProviderStatus('error')).toBe(CreatifyJobStatus.FAILED);
    expect(mapProviderStatus('pending')).toBe(CreatifyJobStatus.PENDING);
    expect(mapProviderStatus('running')).toBe(CreatifyJobStatus.PROCESSING);
    expect(mapProviderStatus('in_queue')).toBe(CreatifyJobStatus.PROCESSING);
    expect(mapProviderStatus('weird')).toBe(CreatifyJobStatus.PROCESSING);
  });
});

describe('CreatifyService — gardes', () => {
  it('Creatify disabled -> Forbidden', async () => {
    const { svc } = build({ config: makeConfig({ enabled: false }) });
    await expect(svc.createVideo({ lotId: LOT.id }, ACTOR)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('API credentials absents -> Forbidden', async () => {
    const { svc } = build({ config: makeConfig({ hasCredentials: false }) });
    await expect(svc.createVideo({ lotId: LOT.id }, ACTOR)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('ni lotId ni saleId (ou les deux) -> BadRequest', async () => {
    const { svc } = build();
    await expect(svc.createVideo({}, ACTOR)).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      svc.createVideo({ lotId: LOT.id, saleId: LOT.sale_id }, ACTOR),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('lot inexistant -> NotFound', async () => {
    const { svc } = build({ ds: makeDataSource(null) });
    await expect(
      svc.createVideo({ lotId: '99999999-9999-9999-9999-999999999999' }, ACTOR),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('vente inexistante -> NotFound', async () => {
    const { svc } = build({ ds: makeDataSource(null, null) });
    await expect(
      svc.createVideo({ saleId: '33333333-3333-3333-3333-333333333333' }, ACTOR),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('CreatifyService — création job (mock Creatify)', () => {
  it('crée un job PROCESSING, langue ar, script arabe imposé, voix arabe résolue', async () => {
    const { svc, client } = build();
    const job = await svc.createVideo({ lotId: LOT.id }, ACTOR);
    expect(job.status).toBe(CreatifyJobStatus.PROCESSING);
    expect(job.creatifyJobId).toBe('cf-1');
    expect(job.language).toBe('ar');
    expect(job.arabicValidationPassed).toBe(true);
    expect(job.voiceId).toBe('acc-ar');

    const payload = client.createLinkToVideo.mock.calls[0][0];
    expect(payload.language).toBe('arabic'); // token backend, jamais fr/en
    expect(payload.override_voice).toBe('acc-ar');
    expect(payload.link).toBe('link-1');
    // Le script transmis est arabe (contient des caractères arabes + marque latine préservée).
    expect(/[؀-ۿ]/.test(String(payload.override_script))).toBe(true);
    expect(String(payload.override_script)).toContain('TLT35');
  });

  it('BACKEND_LANGUAGE_LOCK : script FR fourni -> REJECT', async () => {
    const { svc } = build();
    await expect(
      svc.createVideo(
        { lotId: LOT.id, script: 'Bonjour, participez à cette vente exceptionnelle maintenant.' },
        ACTOR,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('script EN fourni -> REJECT', async () => {
    const { svc } = build();
    await expect(
      svc.createVideo(
        { lotId: LOT.id, script: 'Hello, join this exceptional auction and bid right now please.' },
        ACTOR,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('erreur provider (timeout/429/500) -> job FAILED + rethrow', async () => {
    const client = makeClient({
      createLinkToVideo: jest.fn(async () => {
        throw new Error('HTTP 500');
      }),
    });
    const { svc, repo } = build({ client });
    await expect(svc.createVideo({ lotId: LOT.id }, ACTOR)).rejects.toThrow('HTTP 500');
    const saved = repo.rows.find((r: any) => r.lotId === LOT.id);
    expect(saved.status).toBe(CreatifyJobStatus.FAILED);
    expect(saved.failedReason).toContain('HTTP 500');
  });

  it('aucune voix arabe -> refus (pas de génération non-arabe)', async () => {
    const client = makeClient({ getVoices: jest.fn(async () => [{ name: 'John', accents: [{ id: 'en1', accent_name: 'American English' }] }]) });
    const { svc } = build({ client });
    await expect(svc.createVideo({ lotId: LOT.id }, ACTOR)).rejects.toBeInstanceOf(BadRequestException);
    expect(client.createLinkToVideo).not.toHaveBeenCalled();
  });

  it('double soumission -> Conflict', async () => {
    const { svc } = build();
    await svc.createVideo({ lotId: LOT.id }, ACTOR); // 1er : PROCESSING (non terminal)
    await expect(svc.createVideo({ lotId: LOT.id }, ACTOR)).rejects.toBeInstanceOf(ConflictException);
  });

  it('idempotencyKey -> renvoie le job existant sans nouvel appel', async () => {
    const { svc, client } = build();
    const j1 = await svc.createVideo({ lotId: LOT.id, idempotencyKey: 'key-123456' }, ACTOR);
    const j2 = await svc.createVideo({ lotId: LOT.id, idempotencyKey: 'key-123456' }, ACTOR);
    expect(j2.id).toBe(j1.id);
    expect(client.createLinkToVideo).toHaveBeenCalledTimes(1);
  });
});

describe('CreatifyService — aperçu (aucun crédit)', () => {
  it('buildPreview ne fait AUCUN appel Creatify et renvoie un script arabe valide', async () => {
    const { svc, client } = build();
    const preview = await svc.buildPreview({ lotId: LOT.id, videoLength: 30 });
    expect(preview.language).toBe('ar');
    expect(preview.languagePolicy).toBe('ARABIC_ONLY');
    expect(preview.arabicValidation.passed).toBe(true);
    expect(preview.estimatedCredits).toBeGreaterThan(0);
    expect(client.createLink).not.toHaveBeenCalled();
    expect(client.createLinkToVideo).not.toHaveBeenCalled();
  });
});

describe('CreatifyService — refresh / polling', () => {
  it('refresh applique done -> COMPLETED + video_output + completedAt', async () => {
    const { svc } = build();
    const job = await svc.createVideo({ lotId: LOT.id }, ACTOR);
    const refreshed = await svc.refresh(job.id);
    expect(refreshed.status).toBe(CreatifyJobStatus.COMPLETED);
    expect(refreshed.videoUrl).toBe('https://s3/out.mp4');
    expect(refreshed.completedAt).toBeTruthy();
    expect(refreshed.creditsUsed).toBe(7);
  });
});

describe('CreatifyService — webhook (non fiable + idempotent)', () => {
  it('webhook job inconnu -> ignoré (aucune modification)', async () => {
    const { svc, client } = build();
    const res = await svc.handleWebhook('does-not-exist');
    expect(res.handled).toBe(false);
    expect(res.reason).toBe('unknown_job');
    expect(client.getLinkToVideo).not.toHaveBeenCalled();
  });

  it('webhook job connu -> re-lecture GET authentifiée + mise à jour', async () => {
    const { svc, client } = build();
    const job = await svc.createVideo({ lotId: LOT.id }, ACTOR); // creatifyJobId = cf-1
    const res = await svc.handleWebhook('cf-1');
    expect(res.handled).toBe(true);
    expect(client.getLinkToVideo).toHaveBeenCalledWith('cf-1');
    const updated = await svc.getOrThrow(job.id);
    expect(updated.status).toBe(CreatifyJobStatus.COMPLETED);
  });

  it('webhook duplicate (job déjà terminal) -> idempotent, pas de nouveau GET', async () => {
    const { svc, client } = build();
    await svc.createVideo({ lotId: LOT.id }, ACTOR);
    await svc.handleWebhook('cf-1'); // -> COMPLETED
    const callsAfterFirst = client.getLinkToVideo.mock.calls.length;
    const res = await svc.handleWebhook('cf-1'); // 2e fois
    expect(res.handled).toBe(true);
    expect(res.reason).toBe('idempotent_terminal');
    expect(client.getLinkToVideo.mock.calls.length).toBe(callsAfterFirst);
  });
});
