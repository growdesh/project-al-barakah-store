const BN_DIGITS = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"];
const BN_TO_EN: Record<string, string> = {
  "০": "0",
  "১": "1",
  "২": "2",
  "৩": "3",
  "৪": "4",
  "৫": "5",
  "৬": "6",
  "৭": "7",
  "৮": "8",
  "৯": "9",
};

const MONTHS_BN = [
  "জানুয়ারি",
  "ফেব্রুয়ারি",
  "মার্চ",
  "এপ্রিল",
  "মে",
  "জুন",
  "জুলাই",
  "আগস্ট",
  "সেপ্টেম্বর",
  "অক্টোবর",
  "নভেম্বর",
  "ডিসেম্বর",
];

/**
 * Bangladesh Standard Time (Asia/Dhaka) is permanently UTC+06:00 (no DST).
 * Anchoring all business day keys, formatting, and period filters to UTC+06:00
 * prevents midnight off-by-one discrepancies across timezones and servers.
 */
export const DHAKA_TIMEZONE = "Asia/Dhaka";
const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;
const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function toDhakaShifted(date: Date): Date {
  return new Date(date.getTime() + DHAKA_OFFSET_MS);
}

export function isValidDateKey(value: string): boolean {
  const match = DATE_KEY_RE.exec(value.trim());
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

export function toBn(value: string | number): string {
  return String(value).replace(/[0-9]/g, (d) => BN_DIGITS[Number(d)] ?? d);
}

export function toEnDigits(value: string | number): string {
  return String(value).replace(/[০-৯]/g, (d) => BN_TO_EN[d] ?? d);
}

export function normalizePhone(val: string | number): string {
  return toEnDigits(val).replace(/[\s\-–—()]+/g, "").trim();
}

export function parseAmountInput(value: string | number): number {
  const normalized = toEnDigits(value).replace(/[^\d.-]/g, "");
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatGrouped(value: number, maxDecimals: number): string {
  return new Intl.NumberFormat("en-IN", {
    maximumFractionDigits: maxDecimals,
    minimumFractionDigits: 0,
  }).format(value);
}

export function formatNumberBn(
  n: number | null | undefined,
  opts?: { decimals?: boolean },
): string {
  const safe = Number.isFinite(Number(n)) ? Number(n) : 0;
  return toBn(formatGrouped(safe, opts?.decimals ? 2 : 0));
}

export function formatMoneyBn(
  amount: number | null | undefined,
  opts?: { decimals?: boolean },
): string {
  return `৳ ${formatNumberBn(amount, opts)}`;
}

export function localDayKey(iso: string | Date): string {
  if (typeof iso === "string") {
    const trimmed = iso.trim();
    if (isValidDateKey(trimmed)) return trimmed;
    const date = new Date(trimmed);
    if (Number.isNaN(date.getTime())) return trimmed.slice(0, 10);
    const shifted = toDhakaShifted(date);
    const year = shifted.getUTCFullYear();
    const month = String(shifted.getUTCMonth() + 1).padStart(2, "0");
    const day = String(shifted.getUTCDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }
  if (Number.isNaN(iso.getTime())) return "";
  const shifted = toDhakaShifted(iso);
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const day = String(shifted.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function getTodayDateKey(now: Date = new Date()): string {
  return localDayKey(now);
}

export function shiftDateKey(dateKey: string, deltaDays: number): string {
  const match = DATE_KEY_RE.exec(dateKey.trim());
  if (!match) return getTodayDateKey();
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const shifted = new Date(Date.UTC(year, month - 1, day + deltaDays));
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function getYesterdayDateKey(now: Date = new Date()): string {
  return shiftDateKey(getTodayDateKey(now), -1);
}

/**
 * Resolves a user-selected business date (`YYYY-MM-DD` or ISO string) into a
 * consistent ISO-8601 timestamp anchored to Asia/Dhaka (+06:00).
 * - Preserves `existingIso` when editing and the Dhaka calendar date is unchanged.
 * - Uses current timestamp when selecting today's Dhaka date.
 * - Uses 12:00:00+06:00 (06:00:00Z) for past/custom dates so day-bucketing is
 *   immune to UTC-midnight shifts.
 */
export function resolveBusinessDateIso(
  dateInput?: string,
  opts?: { existingIso?: string; now?: Date },
): string {
  const now = opts?.now ?? new Date();
  const trimmed = String(dateInput ?? "").trim();

  if (!trimmed) {
    return opts?.existingIso ?? now.toISOString();
  }

  if (isValidDateKey(trimmed)) {
    if (opts?.existingIso && localDayKey(opts.existingIso) === trimmed) {
      return opts.existingIso;
    }
    if (trimmed === getTodayDateKey(now)) {
      return now.toISOString();
    }
    return new Date(`${trimmed}T12:00:00+06:00`).toISOString();
  }

  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString();
  }

  return opts?.existingIso ?? now.toISOString();
}

export function formatDateBn(iso: string, withTime = false): string {
  const trimmed = String(iso ?? "").trim();
  const dateOnly = DATE_KEY_RE.exec(trimmed);
  if (dateOnly) {
    const monthIdx = Number(dateOnly[2]) - 1;
    const day = Number(dateOnly[3]);
    return `${toBn(day)} ${MONTHS_BN[monthIdx] ?? ""}`.trim();
  }

  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) return iso;
  const shifted = toDhakaShifted(date);
  const base = `${toBn(shifted.getUTCDate())} ${MONTHS_BN[shifted.getUTCMonth()]}`;
  if (!withTime) return base;
  const hours24 = shifted.getUTCHours();
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  const mins = String(shifted.getUTCMinutes()).padStart(2, "0");
  return `${base} • ${hours12}:${mins} ${hours24 < 12 ? "am" : "pm"}`;
}

export function formatFullDateBn(dateKeyOrIso: string): string {
  const key = localDayKey(dateKeyOrIso);
  const match = DATE_KEY_RE.exec(key);
  if (!match) return formatDateBn(dateKeyOrIso);
  const year = Number(match[1]);
  const monthIdx = Number(match[2]) - 1;
  const day = Number(match[3]);
  return `${toBn(day)} ${MONTHS_BN[monthIdx] ?? ""} ${toBn(year)}`;
}

export function getGreetingBn(now: Date = new Date()): string {
  const hour = toDhakaShifted(now).getUTCHours();
  if (hour >= 5 && hour < 12) return "শুভ সকাল";
  if (hour >= 12 && hour < 16) return "শুভ দুপুর";
  if (hour >= 16 && hour < 18) return "শুভ বিকেল";
  if (hour >= 18 && hour < 21) return "শুভ সন্ধ্যা";
  return "শুভ রাত্রি";
}
