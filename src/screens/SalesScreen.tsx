import {
  ArrowLeft,
  Eye,
  Pencil,
  Plus,
  Printer,
  Receipt,
  Search,
  Trash2,
  TrendingUp,
  Wallet,
  XCircle,
} from "lucide-react";
import {
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import { DateField } from "../components/DateField";
import { ModalDialog } from "../components/ModalDialog";
import { useApp } from "../context/AppContext";
import {
  formatDateBn,
  formatMoneyBn,
  getTodayDateKey,
  localDayKey,
  parseAmountInput,
  toBn,
} from "../lib/format";
import { getExistingCollectionsTotal } from "../lib/invoiceCorrection";
import { navigate } from "../lib/router";
import type { InvoiceStatus, SaleInvoice } from "../types";

interface EditSaleLine {
  key: string;
  productId: string;
  name: string;
  unit: string;
  qtyText: string;
  rateText: string;
}

function invoiceBadge(status: InvoiceStatus) {
  if (status === "paid") {
    return { label: "পরিশোধিত", cls: "dm-badge dm-badge-emerald" };
  }
  if (status === "partial") {
    return { label: "আংশিক", cls: "dm-badge dm-badge-amber" };
  }
  if (status === "cancelled") {
    return { label: "বাতিল", cls: "dm-badge dm-badge-slate" };
  }
  return { label: "বাকি", cls: "dm-badge dm-badge-rose" };
}

export function SalesScreen() {
  const { user, data, toast, createCollection, updateInvoice, cancelInvoice } =
    useApp();

  const [search, setSearch] = useState<string>("");
  const deferredSearch = useDeferredValue(search);
  const [staffFilter, setStaffFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | InvoiceStatus>("all");
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(
    null,
  );
  const [pendingPrint, setPendingPrint] = useState<boolean>(false);

  // Quick inline cash collection modal
  const [collectInvoiceId, setCollectInvoiceId] = useState<string | null>(null);
  const [collectAmountInput, setCollectAmountInput] = useState<string>("");
  const [collectDate, setCollectDate] = useState<string>(() =>
    getTodayDateKey(),
  );
  const [collectNote, setCollectNote] = useState<string>("");
  const [collectSubmitting, setCollectSubmitting] = useState<boolean>(false);

  // Admin-only Sale Entry Correction modal
  const [editInvoiceId, setEditInvoiceId] = useState<string | null>(null);
  const [editCustomerId, setEditCustomerId] = useState<string>("walk-in");
  const [editDate, setEditDate] = useState<string>(() => getTodayDateKey());
  const [editLines, setEditLines] = useState<EditSaleLine[]>([]);
  const [editAddProductId, setEditAddProductId] = useState<string>("");
  const [editDiscountInput, setEditDiscountInput] = useState<string>("0");
  const [editInitialPaidInput, setEditInitialPaidInput] = useState<string>("0");
  const [editNote, setEditNote] = useState<string>("");
  const [editError, setEditError] = useState<string | null>(null);
  const [editSubmitting, setEditSubmitting] = useState<boolean>(false);

  // Admin-only Order Cancellation modal
  const [cancelInvoiceId, setCancelInvoiceId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState<string>("");
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelSubmitting, setCancelSubmitting] = useState<boolean>(false);

  const invoices = data?.invoices ?? [];
  const customers = data?.customers ?? [];
  const products = data?.products ?? [];
  const staffList = data?.staff ?? [];
  const isAdmin = user?.role === "admin";

  const staffOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of staffList) {
      if (
        s.role === "staff" ||
        s.role === "admin" ||
        invoices.some((inv) => inv.staffId === s.id)
      ) {
        map.set(s.id, s.name);
      }
    }
    for (const inv of invoices) {
      if (!map.has(inv.staffId)) {
        map.set(inv.staffId, inv.staffName);
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [staffList, invoices]);

  const filtered = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return invoices.filter((inv) => {
      if (isAdmin && staffFilter !== "all" && inv.staffId !== staffFilter) {
        return false;
      }
      if (statusFilter !== "all" && inv.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        inv.number.toLowerCase().includes(q) ||
        inv.customerName.toLowerCase().includes(q) ||
        inv.customerMobile.toLowerCase().includes(q) ||
        inv.staffName.toLowerCase().includes(q)
      );
    });
  }, [invoices, isAdmin, staffFilter, statusFilter, deferredSearch]);

  const kpis = useMemo(() => {
    let total = 0;
    let paid = 0;
    let due = 0;
    let activeCount = 0;
    for (const inv of filtered) {
      if (inv.status === "cancelled") continue;
      total += inv.total;
      paid += inv.paid;
      due += inv.due;
      activeCount += 1;
    }
    return { total, paid, due, activeCount };
  }, [filtered]);

  const selectedInvoice = useMemo(
    () =>
      selectedInvoiceId
        ? (invoices.find((inv) => inv.id === selectedInvoiceId) ?? null)
        : null,
    [invoices, selectedInvoiceId],
  );

  const collectInvoice = useMemo(
    () =>
      collectInvoiceId
        ? (invoices.find((inv) => inv.id === collectInvoiceId) ?? null)
        : null,
    [invoices, collectInvoiceId],
  );

  const collectCustomer = useMemo(
    () =>
      collectInvoice
        ? customers.find((c) => c.id === collectInvoice.customerId)
        : undefined,
    [collectInvoice, customers],
  );

  const editInvoice = useMemo(
    () =>
      editInvoiceId
        ? (invoices.find((inv) => inv.id === editInvoiceId) ?? null)
        : null,
    [invoices, editInvoiceId],
  );

  const cancelTargetInvoice = useMemo(
    () =>
      cancelInvoiceId
        ? (invoices.find((inv) => inv.id === cancelInvoiceId) ?? null)
        : null,
    [invoices, cancelInvoiceId],
  );

  const cancelExistingCollections = useMemo(
    () =>
      cancelTargetInvoice
        ? getExistingCollectionsTotal(cancelTargetInvoice)
        : 0,
    [cancelTargetInvoice],
  );

  const editSummary = useMemo(() => {
    const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
    const subTotal = round2(
      editLines.reduce((sum, line) => {
        const qty = Math.max(0, parseAmountInput(line.qtyText));
        const rate = Math.max(0, parseAmountInput(line.rateText));
        return sum + round2(qty * rate);
      }, 0),
    );
    const discount = Math.max(0, round2(parseAmountInput(editDiscountInput)));
    const total = Math.max(0, round2(subTotal - discount));
    const existingCollections = editInvoice
      ? getExistingCollectionsTotal(editInvoice)
      : 0;
    const maxInitialPaid = Math.max(0, round2(total - existingCollections));
    const initialPaid = Math.max(
      0,
      round2(parseAmountInput(editInitialPaidInput)),
    );
    const paid = round2(initialPaid + existingCollections);
    const due = Math.max(0, round2(total - paid));
    const discountTooHigh = discount > subTotal;
    const totalBelowCollections = total < existingCollections;
    const initialPaidTooHigh = initialPaid > maxInitialPaid;
    const walkInDueConflict = editCustomerId === "walk-in" && due > 0;
    return {
      subTotal,
      discount,
      total,
      existingCollections,
      maxInitialPaid,
      initialPaid,
      paid,
      due,
      discountTooHigh,
      totalBelowCollections,
      initialPaidTooHigh,
      walkInDueConflict,
    };
  }, [
    editLines,
    editDiscountInput,
    editInitialPaidInput,
    editInvoice,
    editCustomerId,
  ]);

  useEffect(() => {
    if (!pendingPrint || !selectedInvoice) return;
    const timer = window.setTimeout(() => {
      window.print();
      setPendingPrint(false);
    }, 80);
    return () => window.clearTimeout(timer);
  }, [pendingPrint, selectedInvoice]);

  const openQuickCollect = (inv: SaleInvoice) => {
    const cust = customers.find((c) => c.id === inv.customerId);
    const maxCollect = cust ? Math.min(inv.due, cust.due) : inv.due;
    setCollectInvoiceId(inv.id);
    setCollectAmountInput(String(Math.max(0, maxCollect)));
    setCollectDate(getTodayDateKey());
    setCollectNote("");
  };

  const openEditSale = (inv: SaleInvoice) => {
    if (!isAdmin || inv.status === "cancelled") return;
    setEditInvoiceId(inv.id);
    setEditCustomerId(inv.customerId || "walk-in");
    setEditDate(localDayKey(inv.date));
    setEditLines(
      inv.items.map((item, idx) => ({
        key: `${item.productId}-${idx}`,
        productId: item.productId,
        name: item.name,
        unit: item.unit,
        qtyText: String(item.qty),
        rateText: String(item.rate),
      })),
    );
    setEditAddProductId(products[0]?.id ?? "");
    setEditDiscountInput(String(inv.discount ?? 0));
    setEditInitialPaidInput(String(inv.initialPaid ?? 0));
    setEditNote(inv.note ?? "");
    setEditError(null);
  };

  const handleAddEditProduct = () => {
    if (!editAddProductId) return;
    const product = products.find((p) => p.id === editAddProductId);
    if (!product) return;
    setEditLines((prev) => {
      const existingIdx = prev.findIndex((l) => l.productId === product.id);
      if (existingIdx >= 0) {
        return prev.map((line, i) => {
          if (i !== existingIdx) return line;
          const nextQty =
            Math.round((Math.max(0, parseAmountInput(line.qtyText)) + 1) * 100) /
            100;
          return { ...line, qtyText: String(nextQty) };
        });
      }
      return [
        ...prev,
        {
          key: `${product.id}-${Date.now()}`,
          productId: product.id,
          name: product.name,
          unit: product.unit,
          qtyText: "1",
          rateText: String(product.saleRate),
        },
      ];
    });
  };

  const handleEditSaleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !editInvoice || editSubmitting) return;
    setEditError(null);

    if (editLines.length === 0) {
      setEditError("কমপক্ষে একটি পণ্য থাকতে হবে");
      return;
    }

    const parsedItems: Array<{ productId: string; qty: number; rate: number }> =
      [];
    for (const line of editLines) {
      const qty = Math.round(parseAmountInput(line.qtyText) * 100) / 100;
      const rate = Math.round(parseAmountInput(line.rateText) * 100) / 100;
      if (!Number.isFinite(qty) || qty <= 0) {
        setEditError(`${line.name}-এর পরিমাণ শূন্যের বেশি হতে হবে`);
        return;
      }
      if (!Number.isFinite(rate) || rate <= 0) {
        setEditError(`${line.name}-এর বিক্রয় দর শূন্যের বেশি হতে হবে`);
        return;
      }
      parsedItems.push({ productId: line.productId, qty, rate });
    }

    if (editSummary.discountTooHigh) {
      setEditError("ডিসকাউন্ট মোট বিলের চেয়ে বেশি হতে পারবে না");
      return;
    }
    if (editSummary.totalBelowCollections) {
      setEditError(
        `এই চালানের বিপরীতে ইতোমধ্যে ${formatMoneyBn(editSummary.existingCollections)} বাকি আদায় হয়েছে। নিট বিল তার চেয়ে কম হতে পারবে না।`,
      );
      return;
    }
    if (editSummary.initialPaidTooHigh) {
      setEditError(
        editSummary.existingCollections > 0
          ? `নগদ জমা ও পূর্বের বাকি আদায় (${formatMoneyBn(editSummary.existingCollections)}) মিলিয়ে নিট বিলের চেয়ে বেশি হতে পারবে না`
          : "নগদ জমা নিট বিলের চেয়ে বেশি হতে পারবে না",
      );
      return;
    }
    if (editSummary.walkInDueConflict) {
      setEditError(
        "ওয়াক-ইন কাস্টমারের ক্ষেত্রে বাকি রাখা যাবে না। নিবন্ধিত কাস্টমার নির্বাচন করুন অথবা সম্পূর্ণ নগদ জমা দিন।",
      );
      return;
    }

    setEditSubmitting(true);
    try {
      await updateInvoice(editInvoice.id, {
        customerId: editCustomerId,
        date: editDate,
        items: parsedItems,
        discount: editSummary.discount,
        initialPaid: editSummary.initialPaid,
        note: editNote.trim(),
      });
      setEditInvoiceId(null);
      setEditError(null);
    } catch (err) {
      setEditError(
        err instanceof Error ? err.message : "বিক্রয় চালান আপডেট করা যায়নি",
      );
    } finally {
      setEditSubmitting(false);
    }
  };

  const openCancelModal = (inv: SaleInvoice) => {
    if (!isAdmin || inv.status === "cancelled") return;
    setCancelInvoiceId(inv.id);
    setCancelReason("");
    setCancelError(null);
  };

  const handleCancelSaleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !cancelTargetInvoice || cancelSubmitting) return;
    if (cancelExistingCollections > 0) {
      setCancelError(
        `এই চালানের বিপরীতে ইতোমধ্যে ${formatMoneyBn(cancelExistingCollections)} বাকি আদায় হয়েছে, তাই সরাসরি অর্ডার বাতিল করা যাচ্ছে না।`,
      );
      return;
    }
    setCancelError(null);
    setCancelSubmitting(true);
    try {
      await cancelInvoice(
        cancelTargetInvoice.id,
        cancelReason.trim() || undefined,
      );
      setCancelInvoiceId(null);
      setCancelReason("");
      setCancelError(null);
    } catch (err) {
      setCancelError(
        err instanceof Error ? err.message : "অর্ডার বাতিল করা যায়নি",
      );
    } finally {
      setCancelSubmitting(false);
    }
  };

  const handleQuickCollectSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!collectInvoice || collectSubmitting) return;

    const amount = Math.round(parseAmountInput(collectAmountInput) * 100) / 100;
    if (!Number.isFinite(amount) || amount <= 0) {
      toast("আদায়ের সঠিক পরিমাণ লিখুন");
      return;
    }
    if (collectCustomer && amount > collectCustomer.due) {
      toast("আদায়ের পরিমাণ কাস্টমারের মোট বকেয়ার চেয়ে বেশি হতে পারবে না");
      return;
    }

    setCollectSubmitting(true);
    try {
      await createCollection({
        customerId: collectInvoice.customerId,
        date: collectDate,
        invoiceId: collectInvoice.id,
        amount,
        note: collectNote.trim() || undefined,
      });
      setCollectInvoiceId(null);
      setCollectAmountInput("");
      setCollectNote("");
    } catch (err) {
      toast(err instanceof Error ? err.message : "বাকি আদায় সংরক্ষণ করা যায়নি");
    } finally {
      setCollectSubmitting(false);
    }
  };

  if (!user || !data) return null;

  return (
    <div className="dm-stack-md">
      <div className="dm-page-head">
        <div className="dm-page-head-left">
          <button
            type="button"
            aria-label="হোমে ফিরুন"
            onClick={() => navigate("/")}
            className="dm-back-btn"
            style={{ minWidth: 44, minHeight: 44 }}
          >
            <ArrowLeft size={18} aria-hidden="true" />
          </button>
          <div>
            <h1 className="dm-page-title">
              {isAdmin ? "বিক্রয় ও চালান" : "আমার বিক্রি"}
            </h1>
            <p className="dm-page-sub">
              মোট {toBn(invoices.length)}টি বিক্রয় ইনভয়েস
            </p>
          </div>
        </div>
        <div className="dm-page-actions">
          <button
            type="button"
            onClick={() => navigate("/sales/new")}
            className="dm-btn dm-btn-primary"
            style={{ minHeight: 44 }}
          >
            <Plus size={17} aria-hidden="true" />
            <span>নতুন বিক্রি</span>
          </button>
        </div>
      </div>

      {/* 3 KPI Cards */}
      <div className="dm-kpi-grid-3">
        <div className="dm-kpi-card">
          <span className="dm-kpi-icon dm-tone-blue" aria-hidden="true">
            <TrendingUp size={19} />
          </span>
          <span className="dm-kpi-meta">
            <span className="dm-kpi-label">মোট বিক্রি</span>
            <span className="dm-kpi-value dm-text-blue">
              {formatMoneyBn(kpis.total)}
            </span>
            <span className="dm-kpi-sub">
              {toBn(kpis.activeCount)}টি সক্রিয় চালান
            </span>
          </span>
        </div>

        <div className="dm-kpi-card">
          <span className="dm-kpi-icon dm-tone-emerald" aria-hidden="true">
            <Wallet size={19} />
          </span>
          <span className="dm-kpi-meta">
            <span className="dm-kpi-label">নগদ প্রাপ্তি</span>
            <span className="dm-kpi-value dm-text-emerald">
              {formatMoneyBn(kpis.paid)}
            </span>
          </span>
        </div>

        <div className="dm-kpi-card">
          <span className="dm-kpi-icon dm-tone-rose" aria-hidden="true">
            <Receipt size={19} />
          </span>
          <span className="dm-kpi-meta">
            <span className="dm-kpi-label">অবশিষ্ট বাকি</span>
            <span className="dm-kpi-value dm-text-rose">
              {formatMoneyBn(kpis.due)}
            </span>
          </span>
        </div>
      </div>

      {/* Search & Admin Staff Filter */}
      <div className="dm-search-row">
        <div className="dm-search-box">
          <Search size={17} className="dm-search-icon" aria-hidden="true" />
          <input
            type="search"
            aria-label="ইনভয়েস খুঁজুন"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ইনভয়েস নং, কাস্টমার বা মোবাইল খুঁজুন…"
            className="dm-search-input"
          />
        </div>

        {isAdmin && (
          <select
            aria-label="স্টাফ অনুযায়ী ফিল্টার"
            value={staffFilter}
            onChange={(e) => setStaffFilter(e.target.value)}
            className="dm-select"
            style={{ width: "auto", minWidth: 170, maxWidth: "100%" }}
          >
            <option value="all">সব স্টাফ</option>
            {staffOptions.map((st) => (
              <option key={st.id} value={st.id}>
                {st.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Status Filter Pills */}
      <div
        className="dm-pills dm-pills-scroll"
        role="group"
        aria-label="ইনভয়েস অবস্থা ফিল্টার"
      >
        {[
          { id: "all" as const, label: "সব" },
          { id: "paid" as const, label: "পরিশোধিত" },
          { id: "partial" as const, label: "আংশিক" },
          { id: "due" as const, label: "বাকি" },
          { id: "cancelled" as const, label: "বাতিল" },
        ].map((pill) => (
          <button
            key={pill.id}
            type="button"
            aria-pressed={statusFilter === pill.id}
            onClick={() => setStatusFilter(pill.id)}
            className={`dm-pill${statusFilter === pill.id ? " is-active" : ""}`}
            style={{ minHeight: 44 }}
          >
            {pill.label}
          </button>
        ))}
      </div>

      {/* Mobile Card List (< 768px) */}
      <div className="dm-mobile-list" aria-label="বিক্রয় চালানের তালিকা">
        {filtered.length === 0 ? (
          <div className="dm-card dm-empty-inline">
            কোনো বিক্রয় ইনভয়েস পাওয়া যায়নি
          </div>
        ) : (
          filtered.map((inv) => {
            const badge = invoiceBadge(inv.status);
            const isCancelled = inv.status === "cancelled";
            const canCollect =
              !isCancelled && inv.due > 0 && inv.customerId !== "walk-in";
            return (
              <article
                key={inv.id}
                className="dm-mcard"
                style={isCancelled ? { opacity: 0.78 } : undefined}
              >
                <div className="dm-mcard-top">
                  <div className="dm-mcard-head">
                    <strong
                      className={
                        isCancelled ? "dm-text-muted" : "dm-text-emerald"
                      }
                    >
                      {inv.number}
                    </strong>
                    <span className={badge.cls}>{badge.label}</span>
                  </div>
                  <strong
                    className="dm-mcard-amount dm-num"
                    style={
                      isCancelled
                        ? {
                            textDecoration: "line-through",
                            color: "var(--dm-ink-muted)",
                          }
                        : undefined
                    }
                  >
                    {formatMoneyBn(inv.total)}
                  </strong>
                </div>
                <div className="dm-mcard-sub">
                  <strong>{inv.customerName}</strong>
                  <span>
                    {inv.customerMobile || "ওয়াক-ইন"} ·{" "}
                    {formatDateBn(inv.date, true)}
                    {isAdmin ? ` · ${inv.staffName}` : ""}
                  </span>
                </div>
                <div className="dm-mcard-metrics">
                  <span>
                    জমা:{" "}
                    <strong
                      className={`${isCancelled ? "dm-text-muted" : "dm-text-emerald"} dm-num`}
                    >
                      {formatMoneyBn(inv.paid)}
                    </strong>
                  </span>
                  <span>
                    বাকি:{" "}
                    <strong
                      className={`${!isCancelled && inv.due > 0 ? "dm-text-rose" : "dm-text-muted"} dm-num`}
                    >
                      {formatMoneyBn(inv.due)}
                    </strong>
                  </span>
                </div>
                <div className="dm-mcard-actions">
                  <button
                    type="button"
                    onClick={() => setSelectedInvoiceId(inv.id)}
                    className="dm-btn dm-btn-outline dm-btn-sm"
                  >
                    <Eye size={15} aria-hidden="true" />
                    <span>দেখুন</span>
                  </button>
                  {isAdmin && !isCancelled && (
                    <button
                      type="button"
                      onClick={() => openEditSale(inv)}
                      className="dm-btn dm-btn-outline dm-btn-sm"
                    >
                      <Pencil size={14} aria-hidden="true" />
                      <span>সম্পাদনা</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedInvoiceId(inv.id);
                      setPendingPrint(true);
                    }}
                    className="dm-btn dm-btn-outline dm-btn-sm"
                  >
                    <Printer size={15} aria-hidden="true" />
                    <span>প্রিন্ট</span>
                  </button>
                  {canCollect && (
                    <button
                      type="button"
                      onClick={() => openQuickCollect(inv)}
                      className="dm-btn dm-btn-soft-emerald dm-btn-sm"
                    >
                      আদায়
                    </button>
                  )}
                  {isAdmin && !isCancelled && (
                    <button
                      type="button"
                      onClick={() => openCancelModal(inv)}
                      className="dm-btn dm-btn-outline dm-btn-sm"
                      style={{ color: "var(--dm-rose)" }}
                    >
                      <XCircle size={14} aria-hidden="true" />
                      <span>অর্ডার বাতিল</span>
                    </button>
                  )}
                </div>
              </article>
            );
          })
        )}
      </div>

      {/* Desktop Invoices Table (>= 768px) */}
      <div
        tabIndex={0}
        role="region"
        aria-label="বিক্রয় চালানের তালিকা"
        className="dm-table-wrap dm-desktop-table"
      >
        <table className="dm-table">
          <thead>
            <tr>
              <th>ইনভয়েস</th>
              <th>কাস্টমার</th>
              {isAdmin && <th>বিক্রয়কারী</th>}
              <th>মোট</th>
              <th>নগদ জমা</th>
              <th>বাকি ও অবস্থা</th>
              <th>কার্যক্রম</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={isAdmin ? 7 : 6} className="dm-empty-inline">
                  কোনো বিক্রয় ইনভয়েস পাওয়া যায়নি
                </td>
              </tr>
            ) : (
              filtered.map((inv) => {
                const badge = invoiceBadge(inv.status);
                const isCancelled = inv.status === "cancelled";
                const canCollect =
                  !isCancelled && inv.due > 0 && inv.customerId !== "walk-in";

                return (
                  <tr
                    key={inv.id}
                    style={isCancelled ? { opacity: 0.75 } : undefined}
                  >
                    <td>
                      <strong
                        className={
                          isCancelled ? "dm-text-muted" : "dm-text-emerald"
                        }
                        style={{ display: "block" }}
                      >
                        {inv.number}
                      </strong>
                      <small className="dm-text-muted">
                        {formatDateBn(inv.date, true)}
                      </small>
                    </td>
                    <td>
                      <strong style={{ display: "block" }}>
                        {inv.customerName}
                      </strong>
                      <small className="dm-text-muted">
                        {inv.customerMobile || "ওয়াক-ইন"}
                      </small>
                    </td>
                    {isAdmin && <td>{inv.staffName}</td>}
                    <td>
                      <strong
                        style={
                          isCancelled
                            ? {
                                textDecoration: "line-through",
                                color: "var(--dm-ink-muted)",
                              }
                            : undefined
                        }
                      >
                        {formatMoneyBn(inv.total)}
                      </strong>
                    </td>
                    <td
                      className={
                        isCancelled ? "dm-text-muted" : "dm-text-emerald"
                      }
                      style={{ fontWeight: 700 }}
                    >
                      {formatMoneyBn(inv.paid)}
                    </td>
                    <td>
                      <span
                        className={
                          !isCancelled && inv.due > 0
                            ? "dm-text-rose"
                            : "dm-text-muted"
                        }
                        style={{ fontWeight: 700 }}
                      >
                        {formatMoneyBn(inv.due)}
                      </span>
                      <div style={{ marginTop: 3 }}>
                        <span className={badge.cls}>{badge.label}</span>
                      </div>
                    </td>
                    <td>
                      <div className="dm-table-actions">
                        <button
                          type="button"
                          aria-label={`${inv.number} দেখুন`}
                          onClick={() => setSelectedInvoiceId(inv.id)}
                          className="dm-btn dm-btn-outline dm-btn-sm"
                          style={{ minHeight: 44 }}
                        >
                          <Eye size={15} aria-hidden="true" />
                          <span>দেখুন</span>
                        </button>
                        {isAdmin && !isCancelled && (
                          <button
                            type="button"
                            aria-label={`${inv.number} সম্পাদনা করুন`}
                            onClick={() => openEditSale(inv)}
                            className="dm-btn dm-btn-outline dm-btn-sm"
                            style={{ minHeight: 44 }}
                          >
                            <Pencil size={14} aria-hidden="true" />
                            <span>সম্পাদনা</span>
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label={`${inv.number} প্রিন্ট করুন`}
                          onClick={() => {
                            setSelectedInvoiceId(inv.id);
                            setPendingPrint(true);
                          }}
                          className="dm-btn dm-btn-outline dm-btn-sm"
                          style={{ minHeight: 44 }}
                        >
                          <Printer size={15} aria-hidden="true" />
                          <span>প্রিন্ট</span>
                        </button>
                        {canCollect && (
                          <button
                            type="button"
                            onClick={() => openQuickCollect(inv)}
                            className="dm-btn dm-btn-soft-emerald dm-btn-sm"
                            style={{ minHeight: 44 }}
                          >
                            আদায়
                          </button>
                        )}
                        {isAdmin && !isCancelled && (
                          <button
                            type="button"
                            aria-label={`${inv.number} অর্ডার বাতিল করুন`}
                            onClick={() => openCancelModal(inv)}
                            className="dm-btn dm-btn-outline dm-btn-sm"
                            style={{ minHeight: 44, color: "var(--dm-rose)" }}
                          >
                            <XCircle size={14} aria-hidden="true" />
                            <span>বাতিল</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Invoice Detail Modal */}
      <ModalDialog
        open={Boolean(selectedInvoice)}
        onClose={() => {
          setSelectedInvoiceId(null);
          setPendingPrint(false);
        }}
        size="lg"
        title={selectedInvoice ? `চালান #${selectedInvoice.number}` : ""}
        subtitle={
          selectedInvoice
            ? `${data.store.name} · ${formatDateBn(selectedInvoice.date, true)}`
            : undefined
        }
        footer={
          selectedInvoice && (
            <>
              {isAdmin && selectedInvoice.status !== "cancelled" && (
                <button
                  type="button"
                  onClick={() => {
                    const target = selectedInvoice;
                    setSelectedInvoiceId(null);
                    openCancelModal(target);
                  }}
                  className="dm-btn dm-btn-outline"
                  style={{ minHeight: 44, color: "var(--dm-rose)" }}
                >
                  <XCircle size={15} aria-hidden="true" />
                  <span>অর্ডার বাতিল</span>
                </button>
              )}
              {isAdmin && selectedInvoice.status !== "cancelled" && (
                <button
                  type="button"
                  onClick={() => {
                    const target = selectedInvoice;
                    setSelectedInvoiceId(null);
                    openEditSale(target);
                  }}
                  className="dm-btn dm-btn-outline"
                  style={{ minHeight: 44 }}
                >
                  <Pencil size={15} aria-hidden="true" />
                  <span>সম্পাদনা</span>
                </button>
              )}
              {selectedInvoice.status !== "cancelled" &&
                selectedInvoice.due > 0 &&
                selectedInvoice.customerId !== "walk-in" && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = selectedInvoice;
                      setSelectedInvoiceId(null);
                      openQuickCollect(target);
                    }}
                    className="dm-btn dm-btn-soft-emerald"
                    style={{ minHeight: 44 }}
                  >
                    বাকি আদায় করুন
                  </button>
                )}
              <button
                type="button"
                onClick={() => window.print()}
                className="dm-btn dm-btn-outline"
                style={{ minHeight: 44 }}
              >
                <Printer size={16} aria-hidden="true" />
                <span>প্রিন্ট / PDF</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedInvoiceId(null)}
                className="dm-btn dm-btn-primary"
                style={{ minHeight: 44 }}
              >
                বন্ধ করুন
              </button>
            </>
          )
        }
      >
        {selectedInvoice && (
          <div className="dm-stack-sm">
            {selectedInvoice.status === "cancelled" && (
              <div className="dm-alert dm-alert-error" role="status">
                <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                  <strong>এই অর্ডারটি বাতিল করা হয়েছে</strong>
                  <span style={{ fontSize: 12.5 }}>
                    {selectedInvoice.cancelledByName
                      ? `বাতিলকারী: ${selectedInvoice.cancelledByName}`
                      : "অ্যাডমিন কর্তৃক বাতিল"}
                    {selectedInvoice.cancelledAt
                      ? ` · ${formatDateBn(selectedInvoice.cancelledAt, true)}`
                      : ""}
                  </span>
                  {selectedInvoice.cancelReason && (
                    <span style={{ fontSize: 12.5 }}>
                      কারণ: {selectedInvoice.cancelReason}
                    </span>
                  )}
                </div>
              </div>
            )}
            {/* Store & Invoice Info */}
            <div
              className="dm-card dm-card-pad-sm"
              style={{ background: "var(--dm-surface-tint)" }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: 10,
                  marginBottom: 8,
                  paddingBottom: 8,
                  borderBottom: "1px solid var(--dm-line)",
                }}
              >
                <div>
                  <strong style={{ display: "block", fontSize: 15 }}>
                    {data.store.name}
                  </strong>
                  <span className="dm-text-muted" style={{ fontSize: 12.5 }}>
                    {data.store.address} · {data.store.phone}
                  </span>
                </div>
                <span className={invoiceBadge(selectedInvoice.status).cls}>
                  {invoiceBadge(selectedInvoice.status).label}
                </span>
              </div>

              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: 10,
                  fontSize: 13.5,
                }}
              >
                <div>
                  <strong style={{ display: "block" }}>
                    কাস্টমার: {selectedInvoice.customerName}
                  </strong>
                  <span className="dm-text-muted">
                    মোবাইল: {selectedInvoice.customerMobile || "ওয়াক-ইন"}
                  </span>
                </div>
                <div style={{ textAlign: "right" }}>
                  <span className="dm-text-muted" style={{ display: "block" }}>
                    বিক্রয়কারী
                  </span>
                  <strong>{selectedInvoice.staffName}</strong>
                </div>
              </div>

              {selectedInvoice.note && (
                <p
                  className="dm-text-muted"
                  style={{ marginTop: 6, fontSize: 12.5 }}
                >
                  নোট: {selectedInvoice.note}
                </p>
              )}
            </div>

            {/* Line Items */}
            <div
              tabIndex={0}
              role="region"
              aria-label="চালানের পণ্যের তালিকা"
              className="dm-table-wrap"
            >
              <table className="dm-table">
                <thead>
                  <tr>
                    <th>পণ্য</th>
                    <th>পরিমাণ</th>
                    <th>দর</th>
                    <th>মোট</th>
                  </tr>
                </thead>
                <tbody>
                  {selectedInvoice.items.length > 0 ? (
                    selectedInvoice.items.map((item, idx) => (
                      <tr key={`${item.productId}-${idx}`}>
                        <td>{item.name}</td>
                        <td>
                          {toBn(item.qty)} {item.unit}
                        </td>
                        <td>{formatMoneyBn(item.rate)}</td>
                        <td>
                          <strong>{formatMoneyBn(item.total)}</strong>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={4}>
                        মোট {toBn(selectedInvoice.itemsCount)}টি পণ্য
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Summary */}
            <div className="dm-cart-summary">
              <div className="dm-summary-row">
                <span>উপ-মোট</span>
                <strong>{formatMoneyBn(selectedInvoice.subTotal)}</strong>
              </div>
              {selectedInvoice.discount > 0 && (
                <div className="dm-summary-row">
                  <span>ছাড়</span>
                  <strong className="dm-text-amber">
                    − {formatMoneyBn(selectedInvoice.discount)}
                  </strong>
                </div>
              )}
              <div className="dm-summary-row is-total">
                <span>সর্বমোট</span>
                <span>{formatMoneyBn(selectedInvoice.total)}</span>
              </div>
              <div className="dm-summary-row">
                <span>মোট নগদ জমা</span>
                <strong className="dm-text-emerald">
                  {formatMoneyBn(selectedInvoice.paid)}
                </strong>
              </div>
              <div className="dm-summary-row">
                <span>অবশিষ্ট বাকি</span>
                <strong
                  className={
                    selectedInvoice.due > 0 ? "dm-text-rose" : "dm-text-emerald"
                  }
                >
                  {formatMoneyBn(selectedInvoice.due)}
                </strong>
              </div>
            </div>

            <p
              className="dm-text-muted"
              style={{ fontSize: 12, textAlign: "center", marginTop: 4 }}
            >
              {data.settings.invoiceFooter}
            </p>
          </div>
        )}
      </ModalDialog>

      {/* Quick Inline Cash Collection Modal */}
      <ModalDialog
        open={Boolean(collectInvoice)}
        onClose={() => setCollectInvoiceId(null)}
        title="নগদ বাকি আদায়"
        subtitle={
          collectInvoice
            ? `${collectInvoice.customerName} · চালান ${collectInvoice.number}`
            : undefined
        }
        footer={
          <>
            <button
              type="button"
              onClick={() => setCollectInvoiceId(null)}
              className="dm-btn dm-btn-outline"
              style={{ minHeight: 44 }}
            >
              বাতিল
            </button>
            <button
              type="submit"
              form="dm-sales-collect-form"
              disabled={collectSubmitting}
              className="dm-btn dm-btn-primary"
              style={{ minHeight: 44 }}
            >
              {collectSubmitting ? "সংরক্ষণ হচ্ছে…" : "নগদ আদায় সংরক্ষণ"}
            </button>
          </>
        }
      >
        {collectInvoice && (
          <form
            id="dm-sales-collect-form"
            onSubmit={handleQuickCollectSubmit}
            className="dm-form-grid"
          >
            <div
              className="dm-card dm-card-pad-sm"
              style={{ background: "var(--dm-surface-tint)" }}
            >
              <div className="dm-summary-row">
                <span>এই চালানের বাকি</span>
                <strong className="dm-text-rose">
                  {formatMoneyBn(collectInvoice.due)}
                </strong>
              </div>
              {collectCustomer && (
                <div className="dm-summary-row" style={{ marginTop: 4 }}>
                  <span>কাস্টমারের মোট বাকি</span>
                  <strong>{formatMoneyBn(collectCustomer.due)}</strong>
                </div>
              )}
            </div>

            <div className="dm-field">
              <label htmlFor="dm-sc-amount">নগদ আদায়ের পরিমাণ (৳) *</label>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <input
                  id="dm-sc-amount"
                  type="text"
                  inputMode="numeric"
                  required
                  value={collectAmountInput}
                  onChange={(e) => setCollectAmountInput(e.target.value)}
                  className="dm-input"
                  style={{ flex: 1, minWidth: 140 }}
                />
                <button
                  type="button"
                  onClick={() => {
                    const maxVal = collectCustomer
                      ? Math.min(collectInvoice.due, collectCustomer.due)
                      : collectInvoice.due;
                    setCollectAmountInput(String(maxVal));
                  }}
                  className="dm-btn dm-btn-soft-emerald dm-btn-sm"
                  style={{ minHeight: 44 }}
                >
                  সম্পূর্ণ চালান (
                  {formatMoneyBn(
                    collectCustomer
                      ? Math.min(collectInvoice.due, collectCustomer.due)
                      : collectInvoice.due,
                  )}
                  )
                </button>
              </div>
            </div>

            <DateField
              id="dm-sc-date"
              label="আদায়ের তারিখ"
              value={collectDate}
              onChange={setCollectDate}
            />

            <div className="dm-field">
              <label htmlFor="dm-sc-note">নোট (ঐচ্ছিক)</label>
              <input
                id="dm-sc-note"
                value={collectNote}
                onChange={(e) => setCollectNote(e.target.value)}
                placeholder="যেমন: নগদ কাউন্টার আদায়"
                className="dm-input"
              />
            </div>
          </form>
        )}
      </ModalDialog>

      {/* Admin-only Sale Entry Correction Modal */}
      {isAdmin && (
        <ModalDialog
          open={Boolean(editInvoice)}
          onClose={() => {
            if (!editSubmitting) {
              setEditInvoiceId(null);
              setEditError(null);
            }
          }}
          size="lg"
          title={
            editInvoice
              ? `বিক্রয় এন্ট্রি সংশোধন — #${editInvoice.number}`
              : "বিক্রয় এন্ট্রি সংশোধন"
          }
          subtitle="কাস্টমার, তারিখ, পণ্য, দর, ডিসকাউন্ট বা নগদ জমা সংশোধন করুন — স্টক, বাকি ও ক্যাশ স্বয়ংক্রিয়ভাবে সমন্বয় হবে"
          footer={
            <>
              <button
                type="button"
                disabled={editSubmitting}
                onClick={() => {
                  setEditInvoiceId(null);
                  setEditError(null);
                }}
                className="dm-btn dm-btn-outline"
                style={{ minHeight: 44 }}
              >
                বাতিল
              </button>
              <button
                type="submit"
                form="dm-sale-edit-form"
                disabled={
                  editSubmitting ||
                  editLines.length === 0 ||
                  editSummary.discountTooHigh ||
                  editSummary.totalBelowCollections ||
                  editSummary.initialPaidTooHigh ||
                  editSummary.walkInDueConflict
                }
                className="dm-btn dm-btn-primary"
                style={{ minHeight: 44 }}
              >
                {editSubmitting ? "আপডেট হচ্ছে…" : "সংশোধন সংরক্ষণ করুন"}
              </button>
            </>
          }
        >
          {editInvoice && (
            <form
              id="dm-sale-edit-form"
              onSubmit={handleEditSaleSubmit}
              className="dm-form-grid"
            >
              {editError && (
                <div className="dm-alert-error" role="alert">
                  <span>{editError}</span>
                </div>
              )}

              <div className="dm-form-row-2">
                <div className="dm-field">
                  <label htmlFor="dm-se-customer">কাস্টমার নির্বাচন *</label>
                  <select
                    id="dm-se-customer"
                    value={editCustomerId}
                    onChange={(e) => setEditCustomerId(e.target.value)}
                    className="dm-select"
                  >
                    <option value="walk-in">
                      নগদ কাস্টমার (ওয়াক-ইন — শুধু সম্পূর্ণ নগদে)
                    </option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {`${c.name} (${c.mobile}) — বাকি ${formatMoneyBn(c.due)}`}
                      </option>
                    ))}
                  </select>
                </div>

                <DateField
                  id="dm-se-date"
                  label="বিক্রয়ের তারিখ"
                  value={editDate}
                  onChange={setEditDate}
                />
              </div>

              {/* Editable Line Items */}
              <div className="dm-field">
                <label>পণ্যের তালিকা ({toBn(editLines.length)}টি আইটেম)</label>
                <div className="dm-stack-sm">
                  {editLines.map((line) => {
                    const qty = Math.max(0, parseAmountInput(line.qtyText));
                    const rate = Math.max(0, parseAmountInput(line.rateText));
                    const lineTotal = Math.round(qty * rate * 100) / 100;
                    return (
                      <div
                        key={line.key}
                        className="dm-card dm-card-pad-sm"
                        style={{
                          background: "var(--dm-surface-tint)",
                          display: "flex",
                          flexDirection: "column",
                          gap: 8,
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: 8,
                          }}
                        >
                          <div style={{ minWidth: 0 }}>
                            <strong style={{ fontSize: 13.5, display: "block" }}>
                              {line.name}
                            </strong>
                            <span
                              className="dm-text-muted"
                              style={{ fontSize: 12 }}
                            >
                              একক: {line.unit}
                            </span>
                          </div>
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: 8,
                            }}
                          >
                            <strong className="dm-num" style={{ fontSize: 14 }}>
                              {formatMoneyBn(lineTotal)}
                            </strong>
                            <button
                              type="button"
                              aria-label={`${line.name} সরান`}
                              disabled={editLines.length <= 1}
                              onClick={() =>
                                setEditLines((prev) =>
                                  prev.filter((item) => item.key !== line.key),
                                )
                              }
                              className="dm-icon-btn"
                              style={{
                                width: 36,
                                height: 36,
                                minWidth: 36,
                                minHeight: 36,
                                color: "var(--dm-rose)",
                                opacity: editLines.length <= 1 ? 0.4 : 1,
                              }}
                            >
                              <Trash2 size={15} aria-hidden="true" />
                            </button>
                          </div>
                        </div>

                        <div
                          style={{
                            display: "grid",
                            gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                            gap: 8,
                          }}
                        >
                          <label
                            style={{
                              display: "flex",
                              flexDirection: "column",
                              gap: 4,
                              fontSize: 12,
                              color: "var(--dm-muted)",
                            }}
                          >
                            <span>পরিমাণ ({line.unit})</span>
                            <input
                              type="text"
                              inputMode="decimal"
                              value={line.qtyText}
                              onChange={(e) => {
                                const val = e.target.value;
                                setEditLines((prev) =>
                                  prev.map((item) =>
                                    item.key === line.key
                                      ? { ...item, qtyText: val }
                                      : item,
                                  ),
                                );
                              }}
                              className="dm-input dm-num"
                              style={{ minHeight: 40 }}
                            />
                          </label>
                          <label
                            style={{
                              display: "flex",
                              flexDirection: "column",
                              gap: 4,
                              fontSize: 12,
                              color: "var(--dm-muted)",
                            }}
                          >
                            <span>বিক্রয় দর (৳)</span>
                            <input
                              type="text"
                              inputMode="decimal"
                              value={line.rateText}
                              onChange={(e) => {
                                const val = e.target.value;
                                setEditLines((prev) =>
                                  prev.map((item) =>
                                    item.key === line.key
                                      ? { ...item, rateText: val }
                                      : item,
                                  ),
                                );
                              }}
                              className="dm-input dm-num"
                              style={{ minHeight: 40 }}
                            />
                          </label>
                        </div>
                      </div>
                    );
                  })}

                  {/* Add another product from catalog */}
                  {products.length > 0 && (
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <select
                        aria-label="নতুন পণ্য যোগ করুন"
                        value={editAddProductId}
                        onChange={(e) => setEditAddProductId(e.target.value)}
                        className="dm-select"
                        style={{ flex: 1, minWidth: 180 }}
                      >
                        {products.map((p) => (
                          <option key={p.id} value={p.id}>
                            {`${p.name} (${formatMoneyBn(p.saleRate)} / ${p.unit} · স্টক ${toBn(p.stock)})`}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={handleAddEditProduct}
                        className="dm-btn dm-btn-soft-emerald dm-btn-sm"
                        style={{ minHeight: 44 }}
                      >
                        <Plus size={15} aria-hidden="true" />
                        <span>পণ্য যোগ</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Discount & Initial Paid */}
              <div className="dm-form-row-2">
                <div className="dm-field">
                  <label htmlFor="dm-se-discount">ডিসকাউন্ট (৳)</label>
                  <input
                    id="dm-se-discount"
                    type="text"
                    inputMode="decimal"
                    value={editDiscountInput}
                    onChange={(e) => setEditDiscountInput(e.target.value)}
                    className="dm-input dm-num"
                  />
                </div>

                <div className="dm-field">
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 8,
                    }}
                  >
                    <label htmlFor="dm-se-paid">বিক্রয়ের সময় নগদ জমা (৳)</label>
                    <button
                      type="button"
                      onClick={() =>
                        setEditInitialPaidInput(
                          String(editSummary.maxInitialPaid),
                        )
                      }
                      className="dm-section-link"
                    >
                      সম্পূর্ণ নগদ
                    </button>
                  </div>
                  <input
                    id="dm-se-paid"
                    type="text"
                    inputMode="decimal"
                    value={editInitialPaidInput}
                    onChange={(e) => setEditInitialPaidInput(e.target.value)}
                    className="dm-input dm-num"
                  />
                </div>
              </div>

              <div className="dm-field">
                <label htmlFor="dm-se-note">নোট (ঐচ্ছিক)</label>
                <input
                  id="dm-se-note"
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  placeholder="সংশোধনের কারণ বা মন্তব্য…"
                  className="dm-input"
                />
              </div>

              {/* Validation warnings */}
              {editSummary.totalBelowCollections && (
                <div className="dm-alert-error" role="alert">
                  এই চালানে ইতোমধ্যে{" "}
                  {formatMoneyBn(editSummary.existingCollections)} বাকি আদায়
                  হয়েছে। নিট বিল তার চেয়ে কম করা যাবে না।
                </div>
              )}
              {editSummary.initialPaidTooHigh &&
                !editSummary.totalBelowCollections && (
                  <div className="dm-alert-error" role="alert">
                    বিক্রয়ের নগদ জমা সর্বোচ্চ{" "}
                    {formatMoneyBn(editSummary.maxInitialPaid)} হতে পারবে।
                  </div>
                )}
              {editSummary.walkInDueConflict && (
                <div className="dm-alert-error" role="alert">
                  ওয়াক-ইন কাস্টমারের ক্ষেত্রে বাকি রাখা যাবে না। নিবন্ধিত
                  কাস্টমার নির্বাচন করুন অথবা সম্পূর্ণ নগদ জমা দিন।
                </div>
              )}

              {/* Live recalculated summary */}
              <div className="dm-cart-summary">
                <div className="dm-summary-row">
                  <span>উপ-মোট</span>
                  <strong className="dm-num">
                    {formatMoneyBn(editSummary.subTotal)}
                  </strong>
                </div>
                {editSummary.discount > 0 && (
                  <div className="dm-summary-row">
                    <span>ডিসকাউন্ট</span>
                    <strong className="dm-text-amber dm-num">
                      − {formatMoneyBn(editSummary.discount)}
                    </strong>
                  </div>
                )}
                <div className="dm-summary-row is-total">
                  <span>নিট বিল</span>
                  <span className="dm-num">
                    {formatMoneyBn(editSummary.total)}
                  </span>
                </div>
                <div className="dm-summary-row">
                  <span>বিক্রয়ের নগদ জমা</span>
                  <strong className="dm-text-emerald dm-num">
                    {formatMoneyBn(editSummary.initialPaid)}
                  </strong>
                </div>
                {editSummary.existingCollections > 0 && (
                  <div className="dm-summary-row">
                    <span>পূর্বের বাকি আদায় (অপরিবর্তিত)</span>
                    <strong className="dm-text-blue dm-num">
                      + {formatMoneyBn(editSummary.existingCollections)}
                    </strong>
                  </div>
                )}
                <div className="dm-summary-row">
                  <span>অবশিষ্ট বাকি</span>
                  <strong
                    className={`${editSummary.due > 0 ? "dm-text-rose" : "dm-text-emerald"} dm-num`}
                  >
                    {formatMoneyBn(editSummary.due)}
                  </strong>
                </div>
              </div>
            </form>
          )}
        </ModalDialog>
      )}

      {/* Admin-only Order Cancellation Confirmation Modal */}
      {isAdmin && (
        <ModalDialog
          open={Boolean(cancelTargetInvoice)}
          onClose={() => {
            if (cancelSubmitting) return;
            setCancelInvoiceId(null);
            setCancelReason("");
            setCancelError(null);
          }}
          size="md"
          title={
            cancelTargetInvoice
              ? `অর্ডার বাতিল করুন — #${cancelTargetInvoice.number}`
              : "অর্ডার বাতিল"
          }
          subtitle={
            cancelTargetInvoice
              ? `${cancelTargetInvoice.customerName} · ${formatDateBn(cancelTargetInvoice.date, true)}`
              : undefined
          }
          footer={
            <>
              <button
                type="button"
                disabled={cancelSubmitting}
                onClick={() => {
                  setCancelInvoiceId(null);
                  setCancelReason("");
                  setCancelError(null);
                }}
                className="dm-btn dm-btn-outline"
                style={{ minHeight: 44 }}
              >
                ফিরে যান
              </button>
              <button
                type="submit"
                form="cancel-sale-form"
                disabled={cancelSubmitting || cancelExistingCollections > 0}
                className="dm-btn dm-btn-danger"
                style={{ minHeight: 44 }}
              >
                {cancelSubmitting
                  ? "বাতিল হচ্ছে…"
                  : "অর্ডার বাতিল নিশ্চিত করুন"}
              </button>
            </>
          }
        >
          {cancelTargetInvoice && (
            <form
              id="cancel-sale-form"
              onSubmit={handleCancelSaleSubmit}
              className="dm-stack-sm"
            >
              {cancelExistingCollections > 0 && (
                <div className="dm-alert dm-alert-error" role="alert">
                  এই চালানের বিপরীতে ইতোমধ্যে{" "}
                  <strong>{formatMoneyBn(cancelExistingCollections)}</strong> বাকি
                  আদায় হয়েছে, তাই সরাসরি অর্ডার বাতিল করা যাবে না।
                </div>
              )}

              {cancelError && (
                <div className="dm-alert dm-alert-error" role="alert">
                  {cancelError}
                </div>
              )}

              <div
                className="dm-summary-box"
                style={{ background: "var(--dm-surface-tint)" }}
              >
                <div className="dm-summary-row">
                  <span>মোট বিল ({toBn(cancelTargetInvoice.itemsCount)}টি পণ্য)</span>
                  <strong className="dm-num">
                    {formatMoneyBn(cancelTargetInvoice.total)}
                  </strong>
                </div>
                <div className="dm-summary-row">
                  <span>বিক্রয়ের নগদ জমা</span>
                  <strong className="dm-text-emerald dm-num">
                    {formatMoneyBn(cancelTargetInvoice.initialPaid)}
                  </strong>
                </div>
                <div className="dm-summary-row">
                  <span>অবশিষ্ট বাকি</span>
                  <strong className="dm-text-rose dm-num">
                    {formatMoneyBn(cancelTargetInvoice.due)}
                  </strong>
                </div>
              </div>

              <div className="dm-alert dm-alert-warn">
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <strong>বাতিল করলে স্বয়ংক্রিয়ভাবে যা সমন্বয় হবে:</strong>
                  <span style={{ fontSize: 12.5 }}>
                    • বিক্রীত সকল পণ্যের পরিমাণ পুনরায় স্টকে ফেরত যোগ হবে
                  </span>
                  {cancelTargetInvoice.due > 0 &&
                    cancelTargetInvoice.customerId !== "walk-in" && (
                      <span style={{ fontSize: 12.5 }}>
                        • কাস্টমারের বকেয়া থেকে{" "}
                        {formatMoneyBn(cancelTargetInvoice.due)} কমে যাবে
                      </span>
                    )}
                  {cancelTargetInvoice.initialPaid > 0 && (
                    <span style={{ fontSize: 12.5 }}>
                      • নগদ হিসাব / স্টাফের হাতে থাকা ক্যাশ থেকে{" "}
                      {formatMoneyBn(cancelTargetInvoice.initialPaid)} সমন্বয় হবে
                    </span>
                  )}
                </div>
              </div>

              <div className="dm-field">
                <label htmlFor="cancel-sale-reason" className="dm-label">
                  বাতিলের কারণ (ঐচ্ছিক)
                </label>
                <input
                  id="cancel-sale-reason"
                  type="text"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="যেমন: কাস্টমার অর্ডার বাতিল করেছে বা ভুল এন্ট্রি"
                  className="dm-input"
                  maxLength={200}
                />
              </div>
            </form>
          )}
        </ModalDialog>
      )}
    </div>
  );
}
