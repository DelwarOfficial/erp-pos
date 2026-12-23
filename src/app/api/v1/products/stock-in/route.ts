// POST /api/v1/products/stock-in
// One-step product intake for the shop counter:
//   mode "new":      create category/brand on the fly, create the product with an
//                    automatic code (<product number><MMDDYY>), activate it and put
//                    the received quantity into stock at the purchase price.
//   mode "previous": add more stock to an existing product (optionally updating
//                    its purchase and sale price).
// Stock is posted as an "add" stock adjustment with the STOCK_IN reason, so the
// stock ledger, moving average cost and inventory journal stay consistent.

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { authenticateRequest, requirePermission } from '@/lib/auth/middleware';
import { runInTenantContext, withTenant } from '@/lib/db/transaction';
import { withIdempotency, computeRequestHash, requireIdempotencyKey } from '@/lib/idempotency';
import { postStockAdjustment } from '@/domain/commands/m2/PostStockAdjustment';
import { validateProductActivation } from '@/domain/invariants/productActivation';
import { DomainError, errorResponse } from '@/lib/errors/codes';
import { getCorrelationId } from '@/lib/http';
import { addToSupplierBill, resolveSupplier, supplierDue, SUPPLIER_PAY_METHODS } from '@/domain/suppliers/supplierBills';

const money = z.number().min(0).max(1_000_000_000);
const StockInSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('new'),
    warehouse_id: z.string().uuid(),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    // Supplier: an existing one, or a new one with phone / address. Money paid to them now.
    supplier_id: z.string().uuid().optional(),
    new_supplier: z.object({ name: z.string().trim().min(1).max(200), phone: z.string().trim().max(30).optional(), address: z.string().trim().max(500).optional() }).optional(),
    supplier_paid: z.array(z.object({ method: z.enum(SUPPLIER_PAY_METHODS), amount: z.number().min(0) })).max(6).optional(),
    name: z.string().trim().min(1).max(255),
    category_id: z.string().uuid().optional(),
    new_category_name: z.string().trim().min(1).max(120).optional(),
    brand_id: z.string().uuid().optional(),
    new_brand_name: z.string().trim().min(1).max(120).optional(),
    unit: z.enum(['pcs', 'meter']),
    quantity: z.number().positive().max(10_000_000),
    purchase_price: money,
    sale_price: money,
    warranty_period_months: z.number().int().min(0).max(600).optional(),
  }).refine(b => b.category_id || b.new_category_name, { message: 'Select or add a category', path: ['category_id'] }),
  z.object({
    mode: z.literal('previous'),
    warehouse_id: z.string().uuid(),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    // Supplier: an existing one, or a new one with phone / address. Money paid to them now.
    supplier_id: z.string().uuid().optional(),
    new_supplier: z.object({ name: z.string().trim().min(1).max(200), phone: z.string().trim().max(30).optional(), address: z.string().trim().max(500).optional() }).optional(),
    supplier_paid: z.array(z.object({ method: z.enum(SUPPLIER_PAY_METHODS), amount: z.number().min(0) })).max(6).optional(),
    product_id: z.string().uuid(),
    quantity: z.number().positive().max(10_000_000),
    purchase_price: money.optional(),
    sale_price: money.optional(),
  }),
]);

const UNIT_DEFS = {
  pcs: { code: 'PCS', name: 'Pcs', allowFractional: false },
  meter: { code: 'MTR', name: 'Meter', allowFractional: true },
} as const;

/** <product number><MMDDYY>, e.g. the 502nd product added on 16 Dec 2026 → 502121626. */
async function nextProductCode(tx: Prisma.TransactionClient, companyId: string, today: Date): Promise<string> {
  const p2 = (n: number) => String(n).padStart(2, '0');
  const suffix = `${p2(today.getMonth() + 1)}${p2(today.getDate())}${String(today.getFullYear()).slice(-2)}`;
  // Every product ever created (deleted ones too) has used a number, so numbers are never reused.
  let n = (await tx.product.count({ where: { companyId } })) + 1;
  for (;;) {
    const code = `${n}${suffix}`;
    if (!(await tx.product.findFirst({ where: { companyId, code }, select: { id: true } }))) return code;
    n++;
  }
}

async function codeFromName(tx: Prisma.TransactionClient, companyId: string, name: string): Promise<string> {
  const base = (name.normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '').toUpperCase().slice(0, 12)) || 'CAT';
  for (let i = 0; ; i++) {
    const code = i === 0 ? base : `${base}${i + 1}`;
    if (!(await tx.category.findFirst({ where: { companyId, code }, select: { id: true } }))) return code;
  }
}

async function resolveCategory(tx: Prisma.TransactionClient, companyId: string, id?: string, newName?: string) {
  if (id) {
    const c = await tx.category.findFirst({ where: { id, companyId, deletedAt: null, isActive: true } });
    if (!c) throw new DomainError('VALIDATION_FAILED', 'Category not found or inactive', {}, 400);
    return c.id;
  }
  const name = newName!.trim();
  const existing = await tx.category.findFirst({ where: { companyId, parentId: null, name, deletedAt: null } });
  if (existing) return existing.id;
  const created = await tx.category.create({ data: { companyId, name, code: await codeFromName(tx, companyId, name) } });
  return created.id;
}

async function resolveBrand(tx: Prisma.TransactionClient, companyId: string, id?: string, newName?: string) {
  if (id) {
    const b = await tx.brand.findFirst({ where: { id, companyId, deletedAt: null, isActive: true } });
    if (!b) throw new DomainError('VALIDATION_FAILED', 'Brand not found or inactive', {}, 400);
    return b.id;
  }
  if (!newName) return null;
  const name = newName.trim();
  const existing = await tx.brand.findFirst({ where: { companyId, name } });
  if (existing) {
    if (existing.deletedAt || !existing.isActive) await tx.brand.update({ where: { id: existing.id }, data: { deletedAt: null, isActive: true } });
    return existing.id;
  }
  return (await tx.brand.create({ data: { companyId, name } })).id;
}

async function resolveUnit(tx: Prisma.TransactionClient, companyId: string, kind: keyof typeof UNIT_DEFS) {
  const def = UNIT_DEFS[kind];
  const byCode = await tx.unit.findFirst({ where: { companyId, code: def.code } });
  if (byCode) return byCode.id;
  return (await tx.unit.create({ data: { companyId, code: def.code, name: def.name, allowFractional: def.allowFractional } })).id;
}

/** The reason every counter stock-in posts under. Offsets to opening balance equity (no supplier bill). */
async function stockInReason(tx: Prisma.TransactionClient, companyId: string) {
  const existing = await tx.inventoryReasonCode.findFirst({ where: { companyId, code: 'STOCK_IN' } });
  if (existing) {
    if (!existing.isActive || existing.requiresApproval) {
      await tx.inventoryReasonCode.update({ where: { id: existing.id }, data: { isActive: true, requiresApproval: false } });
    }
    return existing.id;
  }
  const policy = await tx.accountingPolicy.findUnique({ where: { companyId } });
  if (!policy) throw new DomainError('VALIDATION_FAILED', 'Set up the accounting policy before adding stock', {}, 409);
  const offset = policy.openingBalanceEquityAccountId ?? policy.inventoryWriteOffAccountId;
  if (!offset) throw new DomainError('VALIDATION_FAILED', 'Set the opening balance equity account in accounting policies before adding stock', {}, 409);
  return (await tx.inventoryReasonCode.create({ data: {
    companyId, code: 'STOCK_IN', name: 'Stock in (counter)', reasonType: 'adjustment',
    requiresApproval: false, defaultExpenseAccountId: offset,
  } })).id;
}

/** Today: now. An earlier date: midday of that day (server local time). A future date is refused. */
function stockInDate(date: string | undefined, now: Date): Date {
  if (!date) return now;
  const pad = (n: number) => String(n).padStart(2, '0');
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  if (date === today) return now;
  if (date > today) throw new DomainError('VALIDATION_FAILED', 'ভবিষ্যতের তারিখে স্টক যোগ করা যাবে না', { date }, 400);
  return new Date(`${date}T12:00:00`);
}

export async function POST(req: NextRequest) {
  const correlationId = getCorrelationId(req);
  try {
    const auth = await authenticateRequest();
    await requirePermission(auth, 'stock_adjustment.post');
    const idempotencyKey = requireIdempotencyKey(req);
    const body = StockInSchema.parse(await req.json());
    if (body.mode === 'new') {
      await requirePermission(auth, 'product.create');
      if (body.new_category_name || body.new_brand_name) await requirePermission(auth, 'category.manage');
    }
    const requestHash = computeRequestHash({ method: 'POST', path: '/api/v1/products/stock-in', body });

    const result = await runInTenantContext(auth.ctx, () =>
      withTenant(auth.ctx, async (tx) =>
        withIdempotency(
          { idempotencyKey, operation: 'product.stock_in', requestHash, companyId: auth.companyId, userId: auth.userId },
          async () => {
            const companyId = auth.companyId;
            const now = new Date();
            // Stock bought on an earlier day: the stock ledger and product code use that date.
            const stockDate = stockInDate(body.date, now);
            const warehouse = await tx.warehouse.findFirst({ where: { id: body.warehouse_id, companyId } });
            if (!warehouse) throw new DomainError('VALIDATION_FAILED', 'Warehouse not found', {}, 404);

            let productId: string;
            let created = false;
            if (body.mode === 'new') {
              const categoryId = await resolveCategory(tx, companyId, body.category_id, body.new_category_name);
              const brandId = await resolveBrand(tx, companyId, body.brand_id, body.new_brand_name);
              const unitId = await resolveUnit(tx, companyId, body.unit);
              const code = await nextProductCode(tx, companyId, stockDate);
              const product = await tx.product.create({ data: {
                companyId, name: body.name, code, categoryId, brandId, unitId, productType: 'standard',
                isSerialized: false, trackBatches: false, warrantyPeriodMonths: body.warranty_period_months || null,
                referenceCost: body.purchase_price, defaultPrice: body.sale_price, isActive: false,
              } });
              await tx.productUnitOption.create({ data: {
                companyId, productId: product.id, unitId, conversionToStockUnit: 1,
                canPurchase: true, canSell: true, isDefaultPurchase: true, isDefaultSale: true,
              } });
              await validateProductActivation(tx, { productId: product.id, companyId });
              await tx.product.update({ where: { id: product.id }, data: { isActive: true, updatedAt: now } });
              await tx.auditLog.create({ data: {
                companyId, userId: auth.userId, correlationId, action: 'product.create', entityType: 'product',
                entityId: product.id, beforeValue: null, afterValue: JSON.stringify({ code, name: body.name, via: 'stock_in' }),
              } });
              productId = product.id;
              created = true;
            } else {
              const product = await tx.product.findFirst({ where: { id: body.product_id, companyId, deletedAt: null } });
              if (!product) throw new DomainError('RESOURCE_NOT_FOUND', 'Product not found', {}, 404);
              if (product.isSerialized || product.trackBatches) {
                throw new DomainError('VALIDATION_FAILED', 'Serialized or batch products need serials/batches: use Inventory → Adjustments', {}, 400);
              }
              const data: Prisma.ProductUpdateInput = { updatedAt: now };
              if (body.purchase_price !== undefined) data.referenceCost = body.purchase_price;
              if (body.sale_price !== undefined) data.defaultPrice = body.sale_price;
              await tx.product.update({ where: { id: product.id }, data });
              productId = product.id;
            }

            const product = await tx.product.findUniqueOrThrow({ where: { id: productId }, include: { unit: true } });
            const unitCost = Number(body.purchase_price ?? product.referenceCost);
            const reasonCodeId = await stockInReason(tx, companyId);
            const adjustment = await postStockAdjustment(tx, {
              companyId, branchId: warehouse.branchId, warehouseId: warehouse.id, adjustmentType: 'add', reasonCodeId,
              businessDate: stockDate, notes: `Stock in: ${product.code} ${product.name}`, postedBy: auth.userId,
              items: [{ productId, quantityDelta: body.quantity, unitCost }],
            }, correlationId);

            // The supplier's bill for that day: this line, and anything paid to them now.
            const supplier = await resolveSupplier(tx, companyId, { supplier_id: body.supplier_id, new_supplier: body.new_supplier });
            const bill = await addToSupplierBill(tx, {
              companyId, supplierId: supplier.id, branchId: warehouse.branchId, date: stockDate, userId: auth.userId,
              product: { id: product.id, name: product.name, code: product.code }, qty: body.quantity, unitCost,
              paid: body.supplier_paid,
            });
            const owed = await supplierDue(tx, companyId, supplier.id);
            const stock = await tx.warehouseStock.findFirst({ where: { companyId, productId, warehouseId: warehouse.id } });
            const qtyOnHand = Number(stock?.qtyOnHand ?? 0);
            return {
              status: 201,
              body: {
                product: { id: product.id, code: product.code, name: product.name, unit: product.unit.code,
                  purchase_price: Number(product.referenceCost), sale_price: Number(product.defaultPrice), created },
                added: { quantity: body.quantity, unit_cost: unitCost, value: Math.round(body.quantity * unitCost * 100) / 100 },
                stock: { warehouse_id: warehouse.id, qty_on_hand: qtyOnHand },
                supplier: { id: supplier.id, name: supplier.name, bill, total_due: owed },
                adjustment,
              },
              resourceType: 'product',
              resourceId: productId,
            };
          },
          tx,
        )),
    );
    return NextResponse.json(result.body, { status: result.status });
  } catch (e) {
    if (e instanceof z.ZodError) {
      return errorResponse(new DomainError('VALIDATION_FAILED', e.issues[0]?.message ?? 'Invalid stock-in payload', { issues: e.issues }, 400), correlationId);
    }
    return errorResponse(e, correlationId);
  }
}
