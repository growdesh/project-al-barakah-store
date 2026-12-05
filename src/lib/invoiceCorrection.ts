import type {
  Customer,
  InvoiceItem,
  InvoiceStatus,
  SaleInvoice,
  UserRole,
} from "../types";
import { formatNumberBn, resolveBusinessDateIso } from "./format";

export interface CorrectionProductSnapshot {
  id: string;
  name: string;
  unit: string;
  saleRate: number;
  purchaseRate: number;
  stock: number;
}

export interface SaleUpdateLineInput {
  productId: string;
  qty: number;
  rate?: number;
}

export interface SaleCorrectionInput {
  customerId: string;
  date?: string;
  items: SaleUpdateLineInput[];
  discount?: number;
  initialPaid: number;
  note?: string;
}

export interface SaleCorrectionStoredItem extends InvoiceItem {
  purchaseRate: number;
}

export interface SaleCorrectionStoredInvoice extends Omit<SaleInvoice, "items"> {
  items: SaleCorrectionStoredItem[];
}

export interface StockUpdateOp {
  productId: string;
  delta: number; // positive restores stock, negative deducts stock
  nextStock: number;
}

export interface CustomerDueUpdateOp {
  customerId: string;
  delta: number;
  nextDue: number;
}

export interface LedgerCorrectionAction {
  type: "none" | "create" | "update" | "delete";
  amount: number;
  party: string;
  date: string;
  note: string;
}

export interface StaffCashCorrectionAction {
  type: "none" | "update";
  staffId: string;
  delta: number;
  nextCashBalance: number;
}

export interface SaleCorrectionPlan {
  updatedInvoice: SaleCorrectionStoredInvoice;
  existingCollectionsTotal: number;
  stockUpdates: StockUpdateOp[];
  customerDueUpdates: CustomerDueUpdateOp[];
  ledgerAction: LedgerCorrectionAction;
  staffCashAction: StaffCashCorrectionAction;
}

export class InvoiceCorrectionError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "InvoiceCorrectionError";
    this.status = status;
  }
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function getExistingCollectionsTotal(
  invoice: Pick<SaleInvoice, "paid" | "initialPaid">,
): number {
  return round2(
    Math.max(0, Number(invoice.paid ?? 0) - Number(invoice.initialPaid ?? 0)),
  );
}

/**
 * Computes the complete, deterministic accounting reconciliation plan for
 * editing an existing sale invoice (stock, customer due, cash ledger,
 * staff cash balance, and updated invoice document).
 */
export function buildSaleCorrectionPlan(params: {
  oldInvoice: SaleCorrectionStoredInvoice;
  input: SaleCorrectionInput;
  productsById: Map<string, CorrectionProductSnapshot>;
  allowNegativeStock: boolean;
  oldCustomer: Customer | null;
  newCustomer: Customer | null;
  ownerRole: UserRole;
  hasExistingSaleLedger: boolean;
  currentStaffCashBalance?: number;
  now?: Date;
}): SaleCorrectionPlan {
  const {
    oldInvoice,
    input,
    productsById,
    allowNegativeStock,
    oldCustomer,
    newCustomer,
    ownerRole,
    hasExistingSaleLedger,
    currentStaffCashBalance = 0,
    now = new Date(),
  } = params;

  if (oldInvoice.status === "cancelled") {
    throw new InvoiceCorrectionError(400, "বাতিল করা অর্ডার সম্পাদনা করা যাবে না");
  }

  const newCustomerId = String(input.customerId ?? "").trim();
  const itemsInput = Array.isArray(input.items) ? input.items : [];
  const discountInput = Number(input.discount ?? 0);
  const initialPaidInput = Number(input.initialPaid ?? 0);
  const note = typeof input.note === "string" ? input.note.trim() : "";

  if (!newCustomerId) {
    throw new InvoiceCorrectionError(400, "কাস্টমার নির্বাচন করুন");
  }
  if (itemsInput.length === 0) {
    throw new InvoiceCorrectionError(400, "কমপক্ষে একটি পণ্য যোগ করুন");
  }
  if (!Number.isFinite(discountInput) || discountInput < 0) {
    throw new InvoiceCorrectionError(400, "ডিসকাউন্টের পরিমাণ সঠিক নয়");
  }
  if (!Number.isFinite(initialPaidInput) || initialPaidInput < 0) {
    throw new InvoiceCorrectionError(400, "নগদ জমার পরিমাণ সঠিক নয়");
  }

  // Index old invoice items for fallback metadata and stock restoration
  const oldItemsByProduct = new Map<string, SaleCorrectionStoredItem>();
  const oldQtyByProduct = new Map<string, number>();
  for (const oldItem of oldInvoice.items) {
    if (!oldItemsByProduct.has(oldItem.productId)) {
      oldItemsByProduct.set(oldItem.productId, oldItem);
    }
    oldQtyByProduct.set(
      oldItem.productId,
      round2((oldQtyByProduct.get(oldItem.productId) ?? 0) + Number(oldItem.qty ?? 0)),
    );
  }

  // Validate and build new invoice line items
  const newQtyByProduct = new Map<string, number>();
  const nextItems: SaleCorrectionStoredItem[] = [];

  for (const line of itemsInput) {
    const productId = String(line?.productId ?? "").trim();
    const qty = Number(line?.qty);
    if (!productId || !Number.isFinite(qty) || qty <= 0) {
      throw new InvoiceCorrectionError(400, "প্রতিটি পণ্যের সঠিক পরিমাণ দিন");
    }

    const catalogProduct = productsById.get(productId);
    const oldFallback = oldItemsByProduct.get(productId);
    if (!catalogProduct && !oldFallback) {
      throw new InvoiceCorrectionError(400, "তালিকাভুক্ত পণ্য খুঁজে পাওয়া যায়নি");
    }

    const itemName = catalogProduct?.name ?? oldFallback!.name;
    const itemUnit = catalogProduct?.unit ?? oldFallback!.unit;
    const itemPurchaseRate = round2(
      Number(catalogProduct?.purchaseRate ?? oldFallback?.purchaseRate ?? 0),
    );
    const defaultRate = catalogProduct?.saleRate ?? oldFallback!.rate;

    let rate = defaultRate;
    if (line.rate !== undefined && line.rate !== null) {
      const customRate = Number(line.rate);
      if (!Number.isFinite(customRate) || customRate <= 0) {
        throw new InvoiceCorrectionError(
          400,
          `${itemName}-এর বিক্রয় মূল্য সঠিক নয়`,
        );
      }
      rate = round2(customRate);
    }

    newQtyByProduct.set(
      productId,
      round2((newQtyByProduct.get(productId) ?? 0) + qty),
    );

    nextItems.push({
      productId,
      name: itemName,
      unit: itemUnit,
      qty: round2(qty),
      rate,
      purchaseRate: itemPurchaseRate,
      total: round2(qty * rate),
    });
  }

  // Reconcile stock deltas per product
  const affectedProductIds = new Set<string>([
    ...oldQtyByProduct.keys(),
    ...newQtyByProduct.keys(),
  ]);
  const stockUpdates: StockUpdateOp[] = [];

  for (const productId of affectedProductIds) {
    const product = productsById.get(productId);
    if (!product) continue; // Deleted catalog item — skip stock mutation safely
    const oldQty = oldQtyByProduct.get(productId) ?? 0;
    const newQty = newQtyByProduct.get(productId) ?? 0;
    const delta = round2(oldQty - newQty);
    if (delta === 0) continue;

    const nextStock = round2(product.stock + delta);
    if (!allowNegativeStock && delta < 0 && nextStock < 0) {
      throw new InvoiceCorrectionError(
        400,
        `${product.name}-এর পর্যাপ্ত স্টক নেই (মজুদ: ${product.stock} ${product.unit})`,
      );
    }
    stockUpdates.push({ productId, delta, nextStock });
  }

  // Reconcile totals & existing collections
  const subTotal = round2(nextItems.reduce((sum, item) => sum + item.total, 0));
  const discount = round2(discountInput);
  if (discount > subTotal) {
    throw new InvoiceCorrectionError(
      400,
      "ডিসকাউন্ট মোট বিলের চেয়ে বেশি হতে পারবে না",
    );
  }

  const total = round2(subTotal - discount);
  const existingCollectionsTotal = getExistingCollectionsTotal(oldInvoice);
  if (total < existingCollectionsTotal) {
    throw new InvoiceCorrectionError(
      400,
      `এই চালানের বিপরীতে ইতোমধ্যে ৳ ${formatNumberBn(existingCollectionsTotal)} বাকি আদায় হয়েছে। নতুন নিট বিল তার চেয়ে কম হতে পারবে না।`,
    );
  }

  const initialPaid = round2(initialPaidInput);
  const maxInitialPaid = round2(total - existingCollectionsTotal);
  if (initialPaid > maxInitialPaid) {
    throw new InvoiceCorrectionError(
      400,
      existingCollectionsTotal > 0
        ? `নগদ জমা ও পূর্বের বাকি আদায় (৳ ${formatNumberBn(existingCollectionsTotal)}) মিলিয়ে নিট বিলের চেয়ে বেশি হতে পারবে না`
        : "নগদ জমা মোট বিলের চেয়ে বেশি হতে পারবে না",
    );
  }

  const paid = round2(initialPaid + existingCollectionsTotal);
  const due = round2(Math.max(0, total - paid));
  const status: InvoiceStatus =
    due === 0 ? "paid" : paid > 0 ? "partial" : "due";

  // Customer validation & due reconciliation
  let customerName = "নগদ কাস্টমার";
  let customerMobile = "";
  const customerDueUpdates: CustomerDueUpdateOp[] = [];

  if (newCustomerId === "walk-in") {
    if (due > 0) {
      throw new InvoiceCorrectionError(
        400,
        "বাকিতে বিক্রির জন্য একজন নিবন্ধিত কাস্টমার নির্বাচন করুন",
      );
    }
  } else {
    if (!newCustomer) {
      throw new InvoiceCorrectionError(
        400,
        "নির্বাচিত কাস্টমার খুঁজে পাওয়া যায়নি",
      );
    }
    customerName = newCustomer.name;
    customerMobile = newCustomer.mobile;
  }

  const oldDue = round2(Number(oldInvoice.due ?? 0));
  if (oldInvoice.customerId === newCustomerId) {
    if (newCustomerId !== "walk-in" && newCustomer) {
      const dueDelta = round2(due - oldDue);
      if (dueDelta !== 0) {
        customerDueUpdates.push({
          customerId: newCustomer.id,
          delta: dueDelta,
          nextDue: Math.max(0, round2(newCustomer.due + dueDelta)),
        });
      }
    }
  } else {
    if (oldInvoice.customerId !== "walk-in" && oldCustomer && oldDue > 0) {
      customerDueUpdates.push({
        customerId: oldCustomer.id,
        delta: round2(-oldDue),
        nextDue: Math.max(0, round2(oldCustomer.due - oldDue)),
      });
    }
    if (newCustomerId !== "walk-in" && newCustomer && due > 0) {
      customerDueUpdates.push({
        customerId: newCustomer.id,
        delta: due,
        nextDue: round2(newCustomer.due + due),
      });
    }
  }

  // Resolve business date (preserve original timestamp if same Dhaka calendar day)
  const resolvedDateIso = resolveBusinessDateIso(input.date, {
    existingIso: oldInvoice.date,
    now,
  });

  // Reconcile cash book (Admin sales) or staff cash balance (Staff sales)
  const ledgerNote = `চালান #${oldInvoice.number} নগদ বিক্রি`;
  let ledgerAction: LedgerCorrectionAction = {
    type: "none",
    amount: initialPaid,
    party: customerName,
    date: resolvedDateIso,
    note: ledgerNote,
  };

  let staffCashAction: StaffCashCorrectionAction = {
    type: "none",
    staffId: oldInvoice.staffId,
    delta: 0,
    nextCashBalance: round2(currentStaffCashBalance),
  };

  if (ownerRole === "admin") {
    if (initialPaid > 0 && hasExistingSaleLedger) {
      ledgerAction = {
        type: "update",
        amount: initialPaid,
        party: customerName,
        date: resolvedDateIso,
        note: ledgerNote,
      };
    } else if (initialPaid > 0 && !hasExistingSaleLedger) {
      ledgerAction = {
        type: "create",
        amount: initialPaid,
        party: customerName,
        date: resolvedDateIso,
        note: ledgerNote,
      };
    } else if (initialPaid === 0 && hasExistingSaleLedger) {
      ledgerAction = {
        type: "delete",
        amount: 0,
        party: customerName,
        date: resolvedDateIso,
        note: ledgerNote,
      };
    }
  } else {
    // Staff sales track received cash in staffCash until Handover
    const paidDelta = round2(initialPaid - Number(oldInvoice.initialPaid ?? 0));
    if (paidDelta !== 0) {
      const nextCashBalance = round2(currentStaffCashBalance + paidDelta);
      if (nextCashBalance < 0) {
        throw new InvoiceCorrectionError(
          400,
          `নগদ জমা কমানো যাচ্ছে না — স্টাফ ইতোমধ্যে এই টাকা অ্যাডমিনের কাছে হ্যান্ডওভার করে দিয়েছেন (স্টাফের কাছে এখন আছে ৳ ${formatNumberBn(currentStaffCashBalance)})।`,
        );
      }
      staffCashAction = {
        type: "update",
        staffId: oldInvoice.staffId,
        delta: paidDelta,
        nextCashBalance,
      };
    }
  }

  const updatedInvoice: SaleCorrectionStoredInvoice = {
    id: oldInvoice.id,
    number: oldInvoice.number,
    date: resolvedDateIso,
    customerId: newCustomerId,
    customerName,
    customerMobile,
    staffId: oldInvoice.staffId,
    staffName: oldInvoice.staffName,
    items: nextItems,
    itemsCount: round2(nextItems.reduce((sum, i) => sum + i.qty, 0)),
    subTotal,
    discount,
    total,
    initialPaid,
    paid,
    due,
    status,
    ...(note ? { note } : {}),
  };

  return {
    updatedInvoice,
    existingCollectionsTotal,
    stockUpdates,
    customerDueUpdates,
    ledgerAction,
    staffCashAction,
  };
}

export interface SaleCancellationPlan {
  cancelledInvoice: SaleCorrectionStoredInvoice;
  stockUpdates: StockUpdateOp[];
  customerDueUpdates: CustomerDueUpdateOp[];
  deleteSaleLedger: boolean;
  staffCashAction: StaffCashCorrectionAction;
}

/**
 * Computes the complete, deterministic accounting reversal plan for
 * cancelling an existing sale order (Admin only):
 * - Restores all line item quantities back into product stock
 * - Reverses remaining due from the customer balance
 * - Deletes the linked Admin sale cash-book entry OR decrements Staff cash-in-hand
 * - Preserves invoice audit details with status: "cancelled"
 */
export function buildSaleCancellationPlan(params: {
  oldInvoice: SaleCorrectionStoredInvoice;
  reason?: string;
  adminUser: { id: string; name: string };
  productsById: Map<string, CorrectionProductSnapshot>;
  oldCustomer: Customer | null;
  ownerRole: UserRole;
  hasExistingSaleLedger: boolean;
  currentStaffCashBalance?: number;
  now?: Date;
}): SaleCancellationPlan {
  const {
    oldInvoice,
    reason,
    adminUser,
    productsById,
    oldCustomer,
    ownerRole,
    hasExistingSaleLedger,
    currentStaffCashBalance = 0,
    now = new Date(),
  } = params;

  if (oldInvoice.status === "cancelled") {
    throw new InvoiceCorrectionError(400, "এই অর্ডারটি ইতোমধ্যে বাতিল করা হয়েছে");
  }

  const existingCollectionsTotal = getExistingCollectionsTotal(oldInvoice);
  if (existingCollectionsTotal > 0) {
    throw new InvoiceCorrectionError(
      400,
      `এই চালানের বিপরীতে ইতোমধ্যে ৳ ${formatNumberBn(existingCollectionsTotal)} বাকি আদায় হয়েছে, তাই সরাসরি অর্ডার বাতিল করা যাচ্ছে না।`,
    );
  }

  // Restore all sold quantities back to product stock
  const qtyByProduct = new Map<string, number>();
  for (const item of oldInvoice.items) {
    qtyByProduct.set(
      item.productId,
      round2((qtyByProduct.get(item.productId) ?? 0) + Number(item.qty ?? 0)),
    );
  }

  const stockUpdates: StockUpdateOp[] = [];
  for (const [productId, restoreQty] of qtyByProduct.entries()) {
    if (restoreQty <= 0) continue;
    const product = productsById.get(productId);
    if (!product) continue;
    stockUpdates.push({
      productId,
      delta: restoreQty,
      nextStock: round2(product.stock + restoreQty),
    });
  }

  // Reverse customer remaining due
  const customerDueUpdates: CustomerDueUpdateOp[] = [];
  const oldDue = round2(Number(oldInvoice.due ?? 0));
  if (oldInvoice.customerId !== "walk-in" && oldCustomer && oldDue > 0) {
    customerDueUpdates.push({
      customerId: oldCustomer.id,
      delta: round2(-oldDue),
      nextDue: Math.max(0, round2(oldCustomer.due - oldDue)),
    });
  }

  // Reverse cash book (Admin) or staff cash balance (Staff)
  const deleteSaleLedger = ownerRole === "admin" && hasExistingSaleLedger;
  const initialPaid = round2(Number(oldInvoice.initialPaid ?? 0));
  let staffCashAction: StaffCashCorrectionAction = {
    type: "none",
    staffId: oldInvoice.staffId,
    delta: 0,
    nextCashBalance: round2(currentStaffCashBalance),
  };

  if (ownerRole === "staff" && initialPaid > 0) {
    const nextCashBalance = round2(currentStaffCashBalance - initialPaid);
    if (nextCashBalance < 0) {
      throw new InvoiceCorrectionError(
        400,
        `অর্ডারটি বাতিল করা যাচ্ছে না — স্টাফ ইতোমধ্যে এই বিক্রির নগদ টাকা অ্যাডমিনের কাছে হ্যান্ডওভার করে দিয়েছেন (স্টাফের কাছে এখন আছে ৳ ${formatNumberBn(currentStaffCashBalance)})।`,
      );
    }
    staffCashAction = {
      type: "update",
      staffId: oldInvoice.staffId,
      delta: round2(-initialPaid),
      nextCashBalance,
    };
  }

  const cleanReason = typeof reason === "string" ? reason.trim() : "";
  const cancelledInvoice: SaleCorrectionStoredInvoice = {
    id: oldInvoice.id,
    number: oldInvoice.number,
    date: oldInvoice.date,
    customerId: oldInvoice.customerId,
    customerName: oldInvoice.customerName,
    customerMobile: oldInvoice.customerMobile,
    staffId: oldInvoice.staffId,
    staffName: oldInvoice.staffName,
    items: oldInvoice.items,
    itemsCount: oldInvoice.itemsCount,
    subTotal: oldInvoice.subTotal,
    discount: oldInvoice.discount,
    total: oldInvoice.total,
    initialPaid: oldInvoice.initialPaid,
    paid: oldInvoice.paid,
    due: oldInvoice.due,
    status: "cancelled",
    ...(oldInvoice.note ? { note: oldInvoice.note } : {}),
    cancelledAt: now.toISOString(),
    cancelledBy: adminUser.id,
    cancelledByName: adminUser.name,
    ...(cleanReason ? { cancelReason: cleanReason } : {}),
  };

  return {
    cancelledInvoice,
    stockUpdates,
    customerDueUpdates,
    deleteSaleLedger,
    staffCashAction,
  };
}
