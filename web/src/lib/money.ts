/** "RM 20", "RM 1,250", "RM 2.50": whole ringgit without decimals, anything else to the sen. Never rounds money. */
export function rm(n: number): string {
  const whole = Math.abs(n - Math.round(n)) < 1e-9
  return `RM ${n.toLocaleString('en-MY', whole ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
