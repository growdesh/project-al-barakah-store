import { Calendar } from "lucide-react";
import { useId } from "react";
import {
  formatFullDateBn,
  getTodayDateKey,
  getYesterdayDateKey,
  isValidDateKey,
} from "../lib/format";

export interface DateFieldProps {
  label?: string;
  value: string;
  onChange: (dateKey: string) => void;
  id?: string;
  disabled?: boolean;
  compact?: boolean;
  hint?: string;
}

export function DateField({
  label = "তারিখ",
  value,
  onChange,
  id,
  disabled = false,
  compact = false,
  hint,
}: DateFieldProps) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const todayKey = getTodayDateKey();
  const yesterdayKey = getYesterdayDateKey();
  const safeValue = isValidDateKey(value) ? value : todayKey;
  const isToday = safeValue === todayKey;
  const isYesterday = safeValue === yesterdayKey;

  const formattedLabel = isToday
    ? `আজ • ${formatFullDateBn(safeValue)}`
    : isYesterday
      ? `গতকাল • ${formatFullDateBn(safeValue)}`
      : formatFullDateBn(safeValue);

  return (
    <div className="dm-field" style={compact ? { gap: 4 } : undefined}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          flexWrap: "wrap",
        }}
      >
        <label
          htmlFor={inputId}
          style={{ display: "inline-flex", alignItems: "center", gap: 5 }}
        >
          <Calendar size={14} aria-hidden="true" />
          <span>{label}</span>
        </label>
        <div
          className="dm-pills"
          style={{ gap: 6, margin: 0 }}
          role="group"
          aria-label="দ্রুত তারিখ বাছাই"
        >
          <button
            type="button"
            className={`dm-pill ${isToday ? "is-active" : ""}`}
            style={{ padding: "3px 10px", fontSize: 12, minHeight: 26 }}
            disabled={disabled}
            onClick={() => onChange(todayKey)}
          >
            আজ
          </button>
          <button
            type="button"
            className={`dm-pill ${isYesterday ? "is-active" : ""}`}
            style={{ padding: "3px 10px", fontSize: 12, minHeight: 26 }}
            disabled={disabled}
            onClick={() => onChange(yesterdayKey)}
          >
            গতকাল
          </button>
        </div>
      </div>

      <input
        id={inputId}
        type="date"
        className="dm-input"
        value={safeValue}
        disabled={disabled}
        onChange={(e) => {
          const next = e.target.value;
          if (isValidDateKey(next)) {
            onChange(next);
          }
        }}
      />

      <div
        className="dm-muted"
        style={{ fontSize: 12, lineHeight: 1.4, display: "flex", justifyContent: "space-between", gap: 8 }}
      >
        <span>{formattedLabel}</span>
        {hint ? <span>{hint}</span> : null}
      </div>
    </div>
  );
}
