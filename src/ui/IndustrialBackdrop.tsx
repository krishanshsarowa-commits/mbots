import { memo, useId } from 'react';
import { cn } from './cn';

export interface IndustrialBackdropProps {
  className?: string;
}

/**
 * Pure static Nothing OS perforated speaker-ring side texture.
 * Uses a single lightweight SVG radial dot pattern clipped to concentric edge arcs
 * with zero timers, zero animations, and zero per-dot DOM nodes.
 */
export const IndustrialBackdrop = memo(function IndustrialBackdrop({
  className,
}: IndustrialBackdropProps) {
  const uid = useId().replace(/:/g, '');
  const leftDotPatternId = `mbots-ring-dots-l-${uid}`;
  const rightDotPatternId = `mbots-ring-dots-r-${uid}`;
  const leftClipId = `mbots-ring-left-${uid}`;
  const rightClipId = `mbots-ring-right-${uid}`;

  return (
    <div
      aria-hidden="true"
      className={cn(
        'mbots-industrial-rings absolute inset-0 overflow-hidden',
        className,
      )}
    >
      {/* Left concentric perforated speaker ring */}
      <svg
        viewBox="0 0 180 600"
        preserveAspectRatio="xMinYMid slice"
        className="absolute inset-y-0 left-0 h-full w-[56px] min-[900px]:w-[108px] xl:w-[144px] opacity-85"
        focusable="false"
      >
        <defs>
          <pattern
            id={leftDotPatternId}
            width="8"
            height="8"
            patternUnits="userSpaceOnUse"
          >
            <circle cx="4" cy="4" r="1.25" fill="var(--ring-dot)" />
          </pattern>
          <clipPath id={leftClipId}>
            <circle cx="-135" cy="300" r="295" />
          </clipPath>
        </defs>
        <g clipPath={`url(#${leftClipId})`}>
          <circle cx="-135" cy="300" r="295" fill="var(--ring-shell)" opacity="0.55" />
          <circle cx="-135" cy="300" r="295" fill={`url(#${leftDotPatternId})`} />
        </g>
        <circle
          cx="-135"
          cy="300"
          r="295"
          fill="none"
          stroke="var(--ring-rim-soft)"
          strokeWidth="1.25"
        />
        <circle
          cx="-135"
          cy="300"
          r="238"
          fill="none"
          stroke="var(--ring-rim)"
          strokeWidth="2.2"
        />
        <circle
          cx="-135"
          cy="300"
          r="192"
          fill="none"
          stroke="var(--ring-rim-soft)"
          strokeWidth="1"
        />
      </svg>

      {/* Right concentric perforated speaker ring with signature red index notch */}
      <svg
        viewBox="0 0 180 600"
        preserveAspectRatio="xMaxYMid slice"
        className="absolute inset-y-0 right-0 h-full w-[56px] min-[900px]:w-[108px] xl:w-[144px] opacity-85"
        focusable="false"
      >
        <defs>
          <pattern
            id={rightDotPatternId}
            width="8"
            height="8"
            patternUnits="userSpaceOnUse"
          >
            <circle cx="4" cy="4" r="1.25" fill="var(--ring-dot)" />
          </pattern>
          <clipPath id={rightClipId}>
            <circle cx="315" cy="300" r="295" />
          </clipPath>
        </defs>
        <g clipPath={`url(#${rightClipId})`}>
          <circle cx="315" cy="300" r="295" fill="var(--ring-shell)" opacity="0.55" />
          <circle cx="315" cy="300" r="295" fill={`url(#${rightDotPatternId})`} />
        </g>
        <circle
          cx="315"
          cy="300"
          r="295"
          fill="none"
          stroke="var(--ring-rim-soft)"
          strokeWidth="1.25"
        />
        <circle
          cx="315"
          cy="300"
          r="238"
          fill="none"
          stroke="var(--ring-rim-soft)"
          strokeWidth="1.5"
        />
        <rect
          x="136"
          y="298"
          width="18"
          height="4"
          rx="2"
          fill="var(--action-red)"
        />
      </svg>
    </div>
  );
});
