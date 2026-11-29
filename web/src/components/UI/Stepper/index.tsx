'use client';

import styles from './Stepper.module.scss';

interface Props {
  /** What is being counted, e.g. "shares to sell" - names both buttons. */
  label: string;
  value: number;
  min?: number;
  max: number;
  onChange: (value: number) => void;
  disabled?: boolean;
}

/** Whole-number −/+ control. It never steps outside `min`..`max`. */
export function Stepper({ label, value, min = 1, max, onChange, disabled = false }: Props) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset brings a legend and border the row layout has no place for
    <div className={styles.stepper} role='group' aria-label={label}>
      <button
        type='button'
        onClick={() => onChange(Math.max(min, value - 1))}
        disabled={disabled || value <= min}
        aria-label={`Decrease ${label}`}
      >
        −
      </button>
      <output className={styles.value} aria-live='polite'>
        {value}
      </output>
      <button
        type='button'
        onClick={() => onChange(Math.min(max, value + 1))}
        disabled={disabled || value >= max}
        aria-label={`Increase ${label}`}
      >
        +
      </button>
    </div>
  );
}
