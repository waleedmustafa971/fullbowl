import { useId } from 'react'
import { BOWL_PATH, BRAND, HEART_PATH, PAW_TRANSFORM, SHINE_PATH, TOES } from '../lib/brand'

const { tx, ty, s } = PAW_TRANSFORM

/** The FullBowl mark. `tone="light"` is for dark backgrounds; `bg` is the colour behind it (keeps the rim crisp). */
export function LogoMark({ size = 36, tone = 'dark', bg = BRAND.cream, className = '' }:
  { size?: number; tone?: 'dark' | 'light'; bg?: string; className?: string }) {
  const id = useId()
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={className} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={`${id}b`} x1="0" y1="30" x2="0" y2="55" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor={BRAND.orangeLight} />
          <stop offset="1" stopColor={BRAND.orange} />
        </linearGradient>
      </defs>
      <g fill={tone === 'light' ? BRAND.cream : BRAND.paw} transform={`translate(${tx} ${ty}) scale(${s})`}>
        <path d={HEART_PATH} />
        {TOES.map(([cx, cy, rx, ry, rot]) => (
          <ellipse key={cx} cx={cx} cy={cy} rx={rx} ry={ry} transform={`rotate(${rot} ${cx} ${cy})`} />
        ))}
      </g>
      <path d={BOWL_PATH} fill={`url(#${id}b)`} stroke={bg} strokeWidth="2.4" paintOrder="stroke" />
      <path d={SHINE_PATH} stroke="#fff" strokeOpacity=".45" strokeWidth="2.2" strokeLinecap="round" fill="none" />
    </svg>
  )
}

/** Mark + "FullBowl" wordmark. */
export function Logo({ size = 36, tone = 'dark', bg, className = '' }:
  { size?: number; tone?: 'dark' | 'light'; bg?: string; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <LogoMark size={size} tone={tone} bg={bg} />
      <span className="text-[1.35rem] font-extrabold leading-none tracking-[-0.03em]">
        <span className={tone === 'light' ? 'text-bowl-50' : 'text-ink'}>Full</span>
        <span className={tone === 'light' ? 'text-bowl-400' : 'text-bowl-600'}>Bowl</span>
      </span>
    </span>
  )
}
