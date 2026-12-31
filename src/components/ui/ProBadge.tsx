import { useId } from 'react';

interface ProBadgeProps {
  size?: 'xs' | 'sm' | 'md';
  className?: string;
}

/**
 * Compact emerald pill badge inspired by the Supabase bolt aesthetic.
 * Pairs beside the "Muffin" wordmark in UI lockups.
 */
export function ProBadge({ size = 'xs', className = '' }: ProBadgeProps) {
  const gradId = useId();
  const sizing =
    size === 'md'
      ? 'gap-1.5 px-2.5 py-1 text-xs sm:text-sm tracking-[0.14em] rounded-lg'
      : size === 'sm'
        ? 'gap-1 px-2 py-0.5 text-[11px] tracking-[0.12em] rounded-md'
        : 'gap-1 px-1.5 py-[2px] text-[10px] tracking-[0.12em] rounded-md';

  const iconSizing =
    size === 'md'
      ? 'h-3.5 w-3.5 sm:h-4 sm:w-4'
      : size === 'sm'
        ? 'h-3 w-3'
        : 'h-2.5 w-2.5';

  return (
    <span
      className={`inline-flex shrink-0 select-none items-center border border-[#3ECF8E]/45 bg-[#3ECF8E]/15 font-display font-extrabold uppercase leading-none text-[#16A36E] shadow-[0_0_12px_rgba(62,207,142,0.22)] dark:border-[#3ECF8E]/40 dark:bg-[#3ECF8E]/15 dark:text-[#3ECF8E] ${sizing} ${className}`}
      aria-label="Pro"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        className={iconSizing}
        aria-hidden="true"
      >
        <path
          d="M13.5 21.3c-.5.7-1.6.3-1.6-.5v-7.1h7.6c1 0 1.5 1.1.9 1.9l-6.9 5.7Z"
          fill={`url(#${gradId})`}
        />
        <path
          d="M10.5 2.7c.5-.7 1.6-.3 1.6.5v7.1H4.5c-1 0-1.5-1.1-.9-1.9l6.9-5.7Z"
          fill="#3ECF8E"
        />
        <defs>
          <linearGradient
            id={gradId}
            x1="12"
            y1="13"
            x2="20"
            y2="21"
            gradientUnits="userSpaceOnUse"
          >
            <stop stopColor="#249361" />
            <stop offset="1" stopColor="#3ECF8E" />
          </linearGradient>
        </defs>
      </svg>
      <span>Pro</span>
    </span>
  );
}
