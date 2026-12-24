import { NextRequest, NextResponse } from 'next/server';
import { requireIdempotencyKey } from "@/lib/idempotency";
import { db } from '@/lib/db';
import { runInTenantContext } from '@/lib/db/transaction';
import { authenticateRequest, requirePermission } from '@/lib/auth/middleware';
import { DomainError } from '@/lib/errors/codes';
import { getTemplate, IMPORT_TEMPLATES, MAX_IMPORT_BYTES } from '@/lib/import-export/templates';
import { validateImport } from '@/lib/import-export/importProcessor';
import crypto from 'node:crypto';
import { requireFeatureFlag } from '@/lib/featureFlags';
import { errorMeta, logger } from '@/lib/logging';
import { checkDistributedRateLimit, unavailableError } from '@/lib/auth/distributedRateLimiter';

// GET /api/v1/import-jobs — list import jobs for the current company
export async function GET(req: NextRequest) {
  let auth;
  // A read needs no Idempotency-Key; requiring one here threw outside any try and turned every list request into an empty 500.
  try {
    auth = await authenticateRequest();
  } catch (e) {
    if (e instanceof DomainError) return NextResponse.json({ error: { code: e.code, message: e.message } }, { status: e.httpStatus });
    return NextResponse.json({ error: { code: 'INTERNAL' } }, { status: 500 });
  }
  

  try {
    await requirePermission(auth, 'import.execute.company'); await runInTenantContext(auth.ctx, async () => { await requireFeatureFlag('import_csv_enabled'); });
    const importLimit = await checkDistributedRateLimit('import-upload-company', auth.companyId, { windowMs: 60 * 60 * 1000, maxAttempts: 20, lockMs: 60 * 60 * 1000, maxLockMs: 60 * 60 * 1000 });
    if (importLimit.unavailable) throw unavailableError();
    if (!importLimit.allowed) return NextResponse.json({ error: { code: 'RATE_LIMITED', message: 'Import limit reached. Try again later.' } }, { status: 429 });
  } catch (e) {
    if (e instanceof DomainError) {
      return NextResponse.json({ error: { code: e.code, message: e.message } }, { status: e.httpStatus });
    }
    // Never continue unauthorized: a non-DomainError means the permission
    // lookup itself failed, so the check did not run. Fail closed.
    throw e;
  }

  const url = new URL(req.url);
  const status = url.searchParams.get('status');
  const jobType = url.searchParams.get('job_type');
  const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '50', 10), 200);
  const offset = parseInt(url.searchParams.get('offset') ?? '0', 10);

  const where: Record<string, unknown> = { companyId: auth.companyId };
  if (status) where.status = status;
  if (jobType) where.jobType = jobType;

  const [jobs, total] = await runInTenantContext(auth.ctx, async () => {
    return Promise.all([
      db.importJob.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: limit,
        skip: offset,
        include: { _count: { select: { errors: true } } },
      }),
      db.importJob.count({ where }),
    ]);
  });

  return NextResponse.json({
    jobs: jobs.map(j => ({
      id: j.id,
      jobType: j.jobType,
      fileName: j.fileName,
      status: j.status,
      totalRows: j.totalRows,
      validRows: j.validRows,
      invalidRows: j.invalidRows,
      committedRows: j.committedRows,
      dryRun: j.dryRun,
      duplicateStrategy: j.duplicateStrategy,
      errorCount: j._count.errors,
      createdBy: j.createdBy,
      createdAt: j.createdAt,
      completedAt: j.completedAt,
    })),
    total,
    limit,
    offset,
  });
}

// POST /api/v1/import-jobs — upload a CSV file for import
// Body (multipart/form-data): file=<csv>, job_type=<product|customer|...>, dry_run=<true|false>, duplicate_strategy=<skip|update|fail>
export async function POST(req: NextRequest) {
  let auth;
    const idempotencyKey = requireIdempotencyKey(req);
  try {
    auth = await authenticateRequest();
  } catch (e) {
    if (e instanceof DomainError) return NextResponse.json({ error: { code: e.code, message: e.message } }, { status: e.httpStatus });
    return NextResponse.json({ error: { code: 'INTERNAL' } }, { status: 500 });
  }
  

  try {
    await requirePermission(auth, 'import.execute.company'); await runInTenantContext(auth.ctx, async () => { await requireFeatureFlag('import_csv_enabled'); });
  } catch (e) {
    if (e instanceof DomainError) {
      return NextResponse.json({ error: { code: e.code, message: e.message } }, { status: e.httpStatus });
    }
    // Never continue unauthorized: a non-DomainError means the permission
    // lookup itself failed, so the check did not run. Fail closed.
    throw e;
  }

  try {
    const formData = await req.formData();
    const file = formData.get('file') as File | null;
    const jobType = formData.get('job_type') as string;
    const dryRun = formData.get('dry_run') === 'true';
    const duplicateStrategy = (formData.get('duplicate_strategy') as string) || 'skip';

    if (!file) {
      return NextResponse.json({ error: { code: 'VALIDATION_FAILED', message: 'File is required' } }, { status: 400 });
    }
    if (!jobType) {
      return NextResponse.json({ error: { code: 'VALIDATION_FAILED', message: 'job_type is required' } }, { status: 400 });
    }

    const template = getTemplate(jobType);
    if (!template) {
      return NextResponse.json({
        error: { code: 'VALIDATION_FAILED', message: `Unknown job_type: ${jobType}. Valid types: ${Object.keys(IMPORT_TEMPLATES).join(', ')}` },
      }, { status: 400 });
    }
    // 'update' on a document template used to be accepted and quietly behave
    // like 'skip'; say which strategies the template supports instead.
    if (!template.allowedDuplicateStrategies.includes(duplicateStrategy)) {
      return NextResponse.json({
        error: { code: 'VALIDATION_FAILED', message: `duplicate_strategy for ${jobType} must be one of: ${template.allowedDuplicateStrategies.join(', ')}` },
      }, { status: 400 });
    }

    if (file.size > MAX_IMPORT_BYTES) {
      return NextResponse.json({
        error: { code: 'VALIDATION_FAILED', message: `The file is larger than ${MAX_IMPORT_BYTES / 1024 / 1024} MB. Split it into smaller files and import each one.` },
      }, { status: 413 });
    }

    // Read file content
    const csvContent = await file.text();
    const fileSha256 = crypto.createHash('sha256').update(csvContent).digest('hex');

    // Create import job + run validation (tenant-scoped writes internally).
    const { job, result } = await runInTenantContext(auth.ctx, async () => {
      const job = await db.importJob.create({
        data: {
          companyId: auth.companyId,
          jobType,
          fileName: file.name,
          objectKey: `imports/${auth.companyId}/${Date.now()}-${file.name}`,
          fileSha256,
          status: 'validating',
          dryRun,
          duplicateStrategy,
          createdBy: auth.userId ?? 'unknown',
        },
      });

      // Run validation
      const result = await validateImport(job.id, auth.companyId, csvContent, template);
      return { job, result };
    });

    return NextResponse.json({
      job: {
        id: job.id,
        jobType,
        fileName: file.name,
        fileSha256,
        status: result.invalidRows === 0 ? 'ready' : (result.validRows > 0 ? 'ready' : 'invalid'),
        totalRows: result.totalRows,
        validRows: result.validRows,
        invalidRows: result.invalidRows,
        dryRun,
        duplicateStrategy,
        controlTotals: result.controlTotals,
        errorCount: result.errors.length,
      },
      message: result.invalidRows === 0
        ? `Validation passed: ${result.validRows} rows ready to import`
        : `Validation found ${result.invalidRows} invalid rows out of ${result.totalRows}. Download errors for details.`,
    }, { status: 201 });
  } catch (e) {
    logger.error('[import-jobs] POST failed', errorMeta(e));
    return NextResponse.json({ error: { code: 'INTERNAL', message: e instanceof Error ? e.message : 'Unknown' } }, { status: 500 });
  }
}
