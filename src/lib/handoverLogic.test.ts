import assert from "node:assert/strict";
import test from "node:test";
import {
  mapFirebaseAuthError,
  normalizePasswordInput,
  phoneToAuthEmail,
  stripInternalDomain,
} from "./authHelpers";
import {
  formatDateBn,
  getTodayDateKey,
  getYesterdayDateKey,
  isValidDateKey,
  localDayKey,
  resolveBusinessDateIso,
  shiftDateKey,
} from "./format";
import { computeStaffPerformance, normalizePhoneDigits } from "./handoverCalc";
import {
  buildSaleCancellationPlan,
  buildSaleCorrectionPlan,
  InvoiceCorrectionError,
  type CorrectionProductSnapshot,
  type SaleCorrectionStoredInvoice,
} from "./invoiceCorrection";
import type { Customer } from "../types";

test("hidden-domain auth helpers normalize Bengali digits and never leak domain", () => {
  assert.equal(phoneToAuthEmail("01568304988"), "01568304988@growdeshit.com");
  assert.equal(phoneToAuthEmail("০১৫৬৮৩০৪৯৮৮"), "01568304988@growdeshit.com");
  assert.equal(phoneToAuthEmail("+8801568304988"), "01568304988@growdeshit.com");
  assert.equal(normalizePasswordInput("০১৫৬৮৩০৪৯৮৮"), "01568304988");
  assert.equal(
    stripInternalDomain("Error for 01568304988@growdeshit.com"),
    "Error for 01568304988",
  );
  const errMsg = mapFirebaseAuthError({ code: "auth/invalid-credential" });
  assert.equal(errMsg.includes("@"), false);
  assert.equal(errMsg.includes("growdeshit"), false);
  assert.equal(errMsg, "মোবাইল নম্বর অথবা পাসওয়ার্ড সঠিক নয়");
});

test("phone number normalizes Bengali digits and +880 prefix", () => {
  assert.equal(normalizePhoneDigits("০১৫৬৮৩০৪৯৮৮"), "01568304988");
  assert.equal(normalizePhoneDigits("+8801711000111"), "01711000111");
  assert.equal(normalizePhoneDigits(" 01711-000-222 "), "01711000222");
});

test("computeStaffPerformance excludes unpaid/due amounts from cashInHand", () => {
  const users = [
    {
      id: "usr-staff-1",
      name: "মো. রাশেদুল ইসলাম",
      phone: "01711000111",
      role: "staff" as const,
      active: true,
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "usr-staff-2",
      name: "মো. কামরুল হাসান",
      phone: "01711000222",
      role: "staff" as const,
      active: true,
      createdAt: "2026-01-01T00:00:00.000Z",
    },
  ];

  // Staff 1 sells ৳1000 (৳600 cash paid, ৳400 due) + ৳500 (৳0 paid, ৳500 due)
  // Staff 1 collects ৳200 due from customer
  // Admin takes ৳500 handover from Staff 1
  // Expected Staff 1 cashInHand = 600 + 200 - 500 = 300 (NEVER counting 900 due!)
  const invoices = [
    { staffId: "usr-staff-1", total: 1000, initialPaid: 600, due: 400 },
    { staffId: "usr-staff-1", total: 500, initialPaid: 0, due: 500 },
    { staffId: "usr-staff-2", total: 750, initialPaid: 0, due: 750 },
  ];
  const collections = [{ staffId: "usr-staff-1", amount: 200 }];
  const handovers = [{ staffId: "usr-staff-1", amount: 500 }];

  const perf = computeStaffPerformance(users, invoices, collections, handovers);
  const s1 = perf.find((p) => p.id === "usr-staff-1");
  const s2 = perf.find((p) => p.id === "usr-staff-2");

  assert.ok(s1);
  assert.equal(s1.totalSales, 1500);
  assert.equal(s1.saleCashReceived, 600);
  assert.equal(s1.dueCashCollected, 200);
  assert.equal(s1.totalCashReceived, 800);
  assert.equal(s1.totalHandedOver, 500);
  assert.equal(s1.cashInHand, 300);
  assert.equal(s1.outstandingDue, 900);

  // Staff 2 only made a credit sale (৳0 paid, ৳750 due) => cashInHand MUST be 0
  assert.ok(s2);
  assert.equal(s2.totalSales, 750);
  assert.equal(s2.cashInHand, 0);
  assert.equal(s2.outstandingDue, 750);
});

test("Asia/Dhaka date helpers avoid UTC midnight off-by-one bugs", () => {
  // 2026-12-04T19:30:00.000Z is 2026-12-05 01:30 AM in Asia/Dhaka (+06:00)
  const lateUtcNow = new Date("2026-12-04T19:30:00.000Z");
  assert.equal(getTodayDateKey(lateUtcNow), "2026-12-05");
  assert.equal(getYesterdayDateKey(lateUtcNow), "2026-12-04");
  assert.equal(localDayKey("2026-12-04T19:30:00.000Z"), "2026-12-05");
  assert.equal(shiftDateKey("2026-12-05", -6), "2026-11-29");
  assert.equal(isValidDateKey("2026-02-29"), false);
  assert.equal(isValidDateKey("2024-02-29"), true);

  // Backdated business date stays on the exact Dhaka date
  const customIso = resolveBusinessDateIso("2026-12-01", { now: lateUtcNow });
  assert.equal(localDayKey(customIso), "2026-12-01");
  assert.equal(formatDateBn(customIso), "১ ডিসেম্বর");

  // Editing an entry without changing Dhaka calendar day preserves exact original timestamp
  const originalIso = "2026-12-04T19:30:00.000Z";
  assert.equal(
    resolveBusinessDateIso("2026-12-05", {
      existingIso: originalIso,
      now: lateUtcNow,
    }),
    originalIso,
  );
});

test("buildSaleCorrectionPlan reconciles wrong customer switch, stock deltas, and admin ledger", () => {
  const products = new Map<string, CorrectionProductSnapshot>([
    [
      "prd-1",
      {
        id: "prd-1",
        name: "চাল ৫০ কেজি",
        unit: "বস্তা",
        saleRate: 3000,
        purchaseRate: 2800,
        stock: 10,
      },
    ],
    [
      "prd-2",
      {
        id: "prd-2",
        name: "তেল ৫ লিটার",
        unit: "জার",
        saleRate: 900,
        purchaseRate: 850,
        stock: 20,
      },
    ],
  ]);

  const custA: Customer = {
    id: "cust-a",
    name: "রহিম ট্রেডার্স",
    mobile: "01711000001",
    area: "ঢাকা",
    openingDue: 0,
    due: 4000,
    createdAt: "2026-01-01T00:00:00.000Z",
  };
  const custB: Customer = {
    id: "cust-b",
    name: "করিম স্টোর",
    mobile: "01711000002",
    area: "ঢাকা",
    openingDue: 0,
    due: 500,
    createdAt: "2026-01-01T00:00:00.000Z",
  };

  const oldInvoice: SaleCorrectionStoredInvoice = {
    id: "inv-1",
    number: "ABS-0001",
    date: "2026-12-04T06:00:00.000Z",
    customerId: "cust-a",
    customerName: custA.name,
    customerMobile: custA.mobile,
    staffId: "adm-1",
    staffName: "অ্যাডমিন",
    items: [
      {
        productId: "prd-1",
        name: "চাল ৫০ কেজি",
        unit: "বস্তা",
        qty: 2,
        rate: 3000,
        purchaseRate: 2800,
        total: 6000,
      },
    ],
    itemsCount: 2,
    subTotal: 6000,
    discount: 0,
    total: 6000,
    initialPaid: 2000,
    paid: 2000,
    due: 4000,
    status: "partial",
  };

  // Switch customer A -> B, change prd-1 qty 2 -> 1, add prd-2 qty 2, discount 100, initialPaid 1500, backdate to 2026-12-02
  const plan = buildSaleCorrectionPlan({
    oldInvoice,
    input: {
      customerId: "cust-b",
      date: "2026-12-02",
      items: [
        { productId: "prd-1", qty: 1, rate: 3000 },
        { productId: "prd-2", qty: 2, rate: 900 },
      ],
      discount: 100,
      initialPaid: 1500,
      note: "কাস্টমার সংশোধন",
    },
    productsById: products,
    allowNegativeStock: false,
    oldCustomer: custA,
    newCustomer: custB,
    ownerRole: "admin",
    hasExistingSaleLedger: true,
  });

  // Totals: subTotal 4800, discount 100, total 4700, paid 1500, due 3200
  assert.equal(plan.updatedInvoice.subTotal, 4800);
  assert.equal(plan.updatedInvoice.total, 4700);
  assert.equal(plan.updatedInvoice.due, 3200);
  assert.equal(plan.updatedInvoice.status, "partial");
  assert.equal(localDayKey(plan.updatedInvoice.date), "2026-12-02");

  // Stock: prd-1 restored +1 (10 -> 11), prd-2 deducted -2 (20 -> 18)
  const p1Stock = plan.stockUpdates.find((s) => s.productId === "prd-1");
  const p2Stock = plan.stockUpdates.find((s) => s.productId === "prd-2");
  assert.equal(p1Stock?.nextStock, 11);
  assert.equal(p2Stock?.nextStock, 18);

  // Customer dues: custA 4000 - 4000 = 0; custB 500 + 3200 = 3700
  const custAUpdate = plan.customerDueUpdates.find((c) => c.customerId === "cust-a");
  const custBUpdate = plan.customerDueUpdates.find((c) => c.customerId === "cust-b");
  assert.equal(custAUpdate?.nextDue, 0);
  assert.equal(custBUpdate?.nextDue, 3700);

  // Admin ledger updated with new amount, customer name, and backdated date
  assert.equal(plan.ledgerAction.type, "update");
  assert.equal(plan.ledgerAction.amount, 1500);
  assert.equal(plan.ledgerAction.party, custB.name);
  assert.equal(localDayKey(plan.ledgerAction.date), "2026-12-02");
});

test("buildSaleCorrectionPlan guards existing collections, walk-in due, and staff cash handover floor", () => {
  const products = new Map<string, CorrectionProductSnapshot>([
    [
      "prd-1",
      {
        id: "prd-1",
        name: "চিনি",
        unit: "কেজি",
        saleRate: 140,
        purchaseRate: 130,
        stock: 50,
      },
    ],
  ]);

  const cust: Customer = {
    id: "cust-1",
    name: "সালাম স্টোর",
    mobile: "01711000003",
    area: "ঢাকা",
    openingDue: 0,
    due: 400,
    createdAt: "2026-01-01T00:00:00.000Z",
  };

  // Invoice had initialPaid=1000, later due collection=600 (paid=1600, due=400)
  const staffInvoice: SaleCorrectionStoredInvoice = {
    id: "inv-staff-1",
    number: "ABS-0002",
    date: "2026-12-04T06:00:00.000Z",
    customerId: "cust-1",
    customerName: cust.name,
    customerMobile: cust.mobile,
    staffId: "usr-staff-1",
    staffName: "স্টাফ ১",
    items: [
      {
        productId: "prd-1",
        name: "চিনি",
        unit: "কেজি",
        qty: 10,
        rate: 200,
        purchaseRate: 130,
        total: 2000,
      },
    ],
    itemsCount: 10,
    subTotal: 2000,
    discount: 0,
    total: 2000,
    initialPaid: 1000,
    paid: 1600,
    due: 400,
    status: "partial",
  };

  // 1. Rejects newTotal < existingCollectionsTotal (600)
  assert.throws(
    () =>
      buildSaleCorrectionPlan({
        oldInvoice: staffInvoice,
        input: {
          customerId: "cust-1",
          items: [{ productId: "prd-1", qty: 2, rate: 200 }],
          initialPaid: 0,
        },
        productsById: products,
        allowNegativeStock: false,
        oldCustomer: cust,
        newCustomer: cust,
        ownerRole: "staff",
        hasExistingSaleLedger: false,
        currentStaffCashBalance: 1000,
      }),
    InvoiceCorrectionError,
  );

  // 2. Rejects lowering staff initialPaid below handed-over floor (staff only has 200 left in hand, trying to reduce by 500)
  assert.throws(
    () =>
      buildSaleCorrectionPlan({
        oldInvoice: staffInvoice,
        input: {
          customerId: "cust-1",
          items: [{ productId: "prd-1", qty: 10, rate: 200 }],
          initialPaid: 500,
        },
        productsById: products,
        allowNegativeStock: false,
        oldCustomer: cust,
        newCustomer: cust,
        ownerRole: "staff",
        hasExistingSaleLedger: false,
        currentStaffCashBalance: 200,
      }),
    InvoiceCorrectionError,
  );

  // 3. Rejects walk-in customer with remaining due
  assert.throws(
    () =>
      buildSaleCorrectionPlan({
        oldInvoice: staffInvoice,
        input: {
          customerId: "walk-in",
          items: [{ productId: "prd-1", qty: 10, rate: 200 }],
          initialPaid: 1000,
        },
        productsById: products,
        allowNegativeStock: false,
        oldCustomer: cust,
        newCustomer: null,
        ownerRole: "staff",
        hasExistingSaleLedger: false,
        currentStaffCashBalance: 1000,
      }),
    InvoiceCorrectionError,
  );

  // 4. Valid staff sale edit: initialPaid 1000 -> 1200 increases staffCash by +200 and preserves existing 600 collection
  const validPlan = buildSaleCorrectionPlan({
    oldInvoice: staffInvoice,
    input: {
      customerId: "cust-1",
      items: [{ productId: "prd-1", qty: 10, rate: 200 }],
      initialPaid: 1200,
    },
    productsById: products,
    allowNegativeStock: false,
    oldCustomer: cust,
    newCustomer: cust,
    ownerRole: "staff",
    hasExistingSaleLedger: false,
    currentStaffCashBalance: 500,
  });

  assert.equal(validPlan.updatedInvoice.initialPaid, 1200);
  assert.equal(validPlan.updatedInvoice.paid, 1800);
  assert.equal(validPlan.updatedInvoice.due, 200);
  assert.equal(validPlan.ledgerAction.type, "none");
  assert.equal(validPlan.staffCashAction.type, "update");
  assert.equal(validPlan.staffCashAction.nextCashBalance, 700);
});

test("buildSaleCancellationPlan restores stock, reverses due/ledger/staffCash, and enforces guards", () => {
  const products = new Map<string, CorrectionProductSnapshot>([
    [
      "prd-1",
      {
        id: "prd-1",
        name: "চাল ৫০ কেজি",
        unit: "বস্তা",
        saleRate: 3000,
        purchaseRate: 2800,
        stock: 10,
      },
    ],
  ]);

  const customer: Customer = {
    id: "cust-1",
    name: "রহিম ট্রেডার্স",
    mobile: "01711000001",
    area: "ঢাকা",
    openingDue: 0,
    due: 4000,
    createdAt: "2026-01-01T00:00:00.000Z",
  };

  const adminInvoice: SaleCorrectionStoredInvoice = {
    id: "inv-adm-1",
    number: "ABS-0010",
    date: "2026-12-04T06:00:00.000Z",
    customerId: "cust-1",
    customerName: customer.name,
    customerMobile: customer.mobile,
    staffId: "adm-1",
    staffName: "অ্যাডমিন",
    items: [
      {
        productId: "prd-1",
        name: "চাল ৫০ কেজি",
        unit: "বস্তা",
        qty: 2,
        rate: 3000,
        purchaseRate: 2800,
        total: 6000,
      },
    ],
    itemsCount: 2,
    subTotal: 6000,
    discount: 0,
    total: 6000,
    initialPaid: 2000,
    paid: 2000,
    due: 4000,
    status: "partial",
  };

  // 1. Admin sale cancellation restores +2 stock, reverses -4000 due, flags deleteSaleLedger
  const adminPlan = buildSaleCancellationPlan({
    oldInvoice: adminInvoice,
    reason: "কাস্টমার অর্ডার বাতিল করেছে",
    adminUser: { id: "adm-1", name: "অ্যাডমিন" },
    productsById: products,
    oldCustomer: customer,
    ownerRole: "admin",
    hasExistingSaleLedger: true,
    now: new Date("2026-12-05T06:00:00.000Z"),
  });

  assert.equal(adminPlan.cancelledInvoice.status, "cancelled");
  assert.equal(adminPlan.cancelledInvoice.cancelledBy, "adm-1");
  assert.equal(adminPlan.cancelledInvoice.cancelledByName, "অ্যাডমিন");
  assert.equal(
    adminPlan.cancelledInvoice.cancelReason,
    "কাস্টমার অর্ডার বাতিল করেছে",
  );
  assert.equal(adminPlan.stockUpdates.length, 1);
  assert.equal(adminPlan.stockUpdates[0]?.nextStock, 12);
  assert.equal(adminPlan.customerDueUpdates.length, 1);
  assert.equal(adminPlan.customerDueUpdates[0]?.nextDue, 0);
  assert.equal(adminPlan.deleteSaleLedger, true);
  assert.equal(adminPlan.staffCashAction.type, "none");

  // 2. Rejects editing or re-cancelling an already-cancelled invoice
  assert.throws(
    () =>
      buildSaleCancellationPlan({
        oldInvoice: adminPlan.cancelledInvoice,
        adminUser: { id: "adm-1", name: "অ্যাডমিন" },
        productsById: products,
        oldCustomer: customer,
        ownerRole: "admin",
        hasExistingSaleLedger: false,
      }),
    InvoiceCorrectionError,
  );

  assert.throws(
    () =>
      buildSaleCorrectionPlan({
        oldInvoice: adminPlan.cancelledInvoice,
        input: {
          customerId: "cust-1",
          items: [{ productId: "prd-1", qty: 1, rate: 3000 }],
          initialPaid: 1000,
        },
        productsById: products,
        allowNegativeStock: false,
        oldCustomer: customer,
        newCustomer: customer,
        ownerRole: "admin",
        hasExistingSaleLedger: false,
      }),
    InvoiceCorrectionError,
  );

  // 3. Rejects cancelling an invoice that already has due collections
  const collectedInvoice: SaleCorrectionStoredInvoice = {
    ...adminInvoice,
    paid: 3500,
    due: 2500,
  };
  assert.throws(
    () =>
      buildSaleCancellationPlan({
        oldInvoice: collectedInvoice,
        adminUser: { id: "adm-1", name: "অ্যাডমিন" },
        productsById: products,
        oldCustomer: customer,
        ownerRole: "admin",
        hasExistingSaleLedger: true,
      }),
    InvoiceCorrectionError,
  );

  // 4. Staff sale cancellation decrements staffCash and rejects if already handed over
  const staffInvoice: SaleCorrectionStoredInvoice = {
    ...adminInvoice,
    id: "inv-stf-1",
    staffId: "usr-staff-1",
    staffName: "স্টাফ ১",
  };

  assert.throws(
    () =>
      buildSaleCancellationPlan({
        oldInvoice: staffInvoice,
        adminUser: { id: "adm-1", name: "অ্যাডমিন" },
        productsById: products,
        oldCustomer: customer,
        ownerRole: "staff",
        hasExistingSaleLedger: false,
        currentStaffCashBalance: 500,
      }),
    InvoiceCorrectionError,
  );

  const staffPlan = buildSaleCancellationPlan({
    oldInvoice: staffInvoice,
    adminUser: { id: "adm-1", name: "অ্যাডমিন" },
    productsById: products,
    oldCustomer: customer,
    ownerRole: "staff",
    hasExistingSaleLedger: false,
    currentStaffCashBalance: 2500,
  });

  assert.equal(staffPlan.deleteSaleLedger, false);
  assert.equal(staffPlan.staffCashAction.type, "update");
  assert.equal(staffPlan.staffCashAction.delta, -2000);
  assert.equal(staffPlan.staffCashAction.nextCashBalance, 500);
});

test("computeStaffPerformance ignores cancelled invoices", () => {
  const users = [
    {
      id: "usr-staff-1",
      name: "স্টাফ ১",
      phone: "01711000111",
      role: "staff" as const,
      active: true,
      createdAt: "2026-01-01T00:00:00.000Z",
    },
  ];

  const invoices = [
    {
      staffId: "usr-staff-1",
      total: 1000,
      initialPaid: 600,
      due: 400,
      status: "partial" as const,
    },
    {
      staffId: "usr-staff-1",
      total: 5000,
      initialPaid: 3000,
      due: 2000,
      status: "cancelled" as const,
    },
  ];

  const perf = computeStaffPerformance(users, invoices, [], []);
  const s1 = perf[0];
  assert.ok(s1);
  assert.equal(s1.salesCount, 1);
  assert.equal(s1.totalSales, 1000);
  assert.equal(s1.saleCashReceived, 600);
  assert.equal(s1.cashInHand, 600);
  assert.equal(s1.outstandingDue, 400);
});
