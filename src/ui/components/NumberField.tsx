/**
 * Numeric text field that commits on Enter / blur.
 *
 * The number shown is rounded for reading; the model keeps every digit. So leaving the field without
 * typing changes nothing (committing the rounded text would quietly change a dimension), Escape
 * always cancels, and text that is not one plain number in the allowed range is refused, never
 * turned into a nearby plausible value.
 */
import { useEffect, useRef, useState } from 'react';
import { showToast } from '../runtime';
import { useT } from '../i18n';

export interface NumberFieldProps {
  value: number;
  onChange(v: number): void;
  min: number;
  max: number;
  /** decimals shown */
  digits?: number;
  label: string;
  suffix?: string;
  className?: string;
  large?: boolean;
}

/** A number typed by hand: an optional sign, digits, at most one decimal point or comma. Anything else (`10mmx`, `12/48`, `1.2.3`) is not a number. */
export function parseNumberText(text: string): number | null {
  const m = /^\s*([-+]?)(\d+(?:[.,]\d*)?|[.,]\d+)\s*$/.exec(text);
  if (!m) return null;
  const v = Number(m[1] + m[2].replace(',', '.'));
  return Number.isFinite(v) ? v : null;
}

export type FieldOutcome = { kind: 'keep' } | { kind: 'set'; value: number } | { kind: 'bad' };

/**
 * What leaving the field does. `shown` is the text the field showed when it was entered: if that is
 * still the text, nothing was typed and the full-precision value stays exactly as it is.
 */
export function fieldOutcome(text: string, shown: string, value: number, min: number, max: number): FieldOutcome {
  if (text === shown) return { kind: 'keep' };
  const v = parseNumberText(text);
  if (v === null || v < min || v > max) return { kind: 'bad' };
  return v === value ? { kind: 'keep' } : { kind: 'set', value: v };
}

export function NumberField({ value, onChange, min, max, digits = 0, label, suffix, className, large }: NumberFieldProps) {
  const t = useT();
  const fmt = (v: number) => (Number.isFinite(v) ? String(+v.toFixed(digits)) : '');
  const [text, setText] = useState(fmt(value));
  const [editing, setEditing] = useState(false);
  const [bad, setBad] = useState(false);
  /** the text when the field was entered */
  const shown = useRef('');
  /** set by Escape, read by the blur that follows (state would still hold the typed text) */
  const cancelled = useRef(false);
  useEffect(() => {
    if (!editing) setText(fmt(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, editing, digits]);

  const commit = () => {
    setEditing(false);
    if (cancelled.current) {
      cancelled.current = false;
      setText(fmt(value));
      return;
    }
    const r = fieldOutcome(text, shown.current, value, min, max);
    if (r.kind === 'set') {
      setText(fmt(r.value));
      onChange(r.value);
      return;
    }
    setText(fmt(value));
    if (r.kind === 'bad') {
      const range = (v: number) => String(+v.toFixed(Math.max(digits, 2)));
      setBad(true);
      window.setTimeout(() => setBad(false), 2500);
      showToast(t('field.range', { min: range(min), max: range(max) }), 'error', 4000);
    }
  };

  return (
    <span className={`numfield${large ? ' numfield--large' : ''}${bad ? ' numfield--bad' : ''}${className ? ` ${className}` : ''}`}>
      <input
        type="text"
        inputMode="decimal"
        enterKeyHint="done"
        aria-label={label}
        aria-invalid={bad || undefined}
        value={text}
        onFocus={(e) => {
          shown.current = e.currentTarget.value;
          cancelled.current = false;
          setEditing(true);
          e.currentTarget.select();
        }}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.currentTarget.blur();
          } else if (e.key === 'Escape') {
            cancelled.current = true;
            e.currentTarget.blur();
          }
        }}
      />
      {suffix && <span className="numfield-suffix">{suffix}</span>}
    </span>
  );
}
