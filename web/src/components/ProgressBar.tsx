export default function ProgressBar({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-bowl-100" role="progressbar"
      aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.round(value)}>
      <div className="h-full rounded-full bg-bowl-500 transition-all" style={{ width: `${pct}%` }} />
    </div>
  )
}
