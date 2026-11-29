import type { IconName } from '@/assets/sprite/types';

interface Props {
  name: IconName;
  className?: string;
  /** Names the icon for assistive tech. Leave it out when the icon sits next
   *  to text that already says the same thing - which is nearly always. */
  label?: string;
}

/** Sprite icon - size and color come from the surrounding CSS (currentColor). */
export function Icon({ name, className, label }: Props) {
  const sprite = <use href={`/sprite.svg#${name}`} />;
  return label ? (
    <svg role='img' aria-label={label} className={className}>
      {sprite}
    </svg>
  ) : (
    <svg aria-hidden='true' className={className}>
      {sprite}
    </svg>
  );
}
