// M4 ask policy: which suggested-amount set ("arm") the donate box shows. Thompson sampling on expected revenue
// per impression: conversion rate ~ Beta(1 + conversions, 1 + impressions - conversions), times the arm's mean
// gift shrunk toward its middle suggested amount (GIFT_PRIOR_WEIGHT pseudo-gifts). notebooks/m4_bandit_sim.py
// runs this same rule in simulation against fixed asks and a uniform A/B split.

export const ARMS: Record<string, [number, number, number]> = {
  'a10-20-50': [10, 20, 50],
  'a20-50-100': [20, 50, 100],
}
export const GIFT_PRIOR_WEIGHT = 3

export interface ArmStats { arm: string; impressions: number; conversions: number; revenueRm: number }

/** Gamma(shape, 1) by Marsaglia & Tsang (2000); shape >= 1 here (Beta parameters start at 1). */
function gamma(shape: number, rand: () => number): number {
  const d = shape - 1 / 3, c = 1 / Math.sqrt(9 * d)
  for (;;) {
    let x: number, v: number
    do {
      // standard normal by Box-Muller
      x = Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand())
      v = 1 + c * x
    } while (v <= 0)
    v = v * v * v
    const u = rand()
    if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v
  }
}
export function sampleBeta(a: number, b: number, rand: () => number = Math.random): number {
  const x = gamma(a, rand), y = gamma(b, rand)
  return x / (x + y)
}

export function meanGift(s: ArmStats): number {
  const prior = ARMS[s.arm][1]
  return (s.revenueRm + GIFT_PRIOR_WEIGHT * prior) / (s.conversions + GIFT_PRIOR_WEIGHT)
}

export function chooseArm(stats: ArmStats[], rand: () => number = Math.random): string {
  let best = '', bestV = -1
  for (const arm of Object.keys(ARMS)) {
    const s = stats.find((x) => x.arm === arm) ?? { arm, impressions: 0, conversions: 0, revenueRm: 0 }
    const conv = sampleBeta(1 + s.conversions, 1 + Math.max(0, s.impressions - s.conversions), rand)
    const v = conv * meanGift(s)
    if (v > bestV) { best = arm; bestV = v }
  }
  return best
}
