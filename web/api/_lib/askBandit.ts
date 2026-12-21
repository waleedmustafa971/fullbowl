// M4 ask policy: which suggested-amount set ("arm") the donate box shows. Thompson sampling on expected revenue
// per impression: conversion rate ~ Beta(1 + conversions, 1 + impressions - conversions), times the arm's mean
// gift shrunk toward its middle suggested amount (GIFT_PRIOR_WEIGHT pseudo-gifts). notebooks/m4_bandit_sim.py
// runs this same rule in simulation against fixed asks and a uniform A/B split.
//
// Holdout: HOLDOUT_SHARE of new (visitor, pet) pairs get an arm uniformly at random instead. Comparing the two groups
// gives an unbiased estimate of what the bandit actually adds once real donors arrive (the simulation can only
// assume donor behaviour). Every impression also stores its propensity, the probability that the mixed policy shows
// that arm, so future policies can be evaluated offline on the logged data by inverse propensity weighting
// (Li et al. 2011, "Unbiased offline evaluation of contextual-bandit-based news article recommendation algorithms").

export const ARMS: Record<string, [number, number, number]> = {
  'a10-20-50': [10, 20, 50],
  'a20-50-100': [20, 50, 100],
}
export const GIFT_PRIOR_WEIGHT = 3
export const HOLDOUT_SHARE = 0.1
export type AskPolicy = 'thompson' | 'holdout'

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

/** Probability that Thompson sampling picks each arm in this state, estimated from `draws` posterior draws. */
export function thompsonProbabilities(stats: ArmStats[], draws = 400, rand: () => number = Math.random): Record<string, number> {
  const n: Record<string, number> = Object.fromEntries(Object.keys(ARMS).map((a) => [a, 0]))
  for (let i = 0; i < draws; i++) n[chooseArm(stats, rand)]++
  return Object.fromEntries(Object.entries(n).map(([a, c]) => [a, c / draws]))
}

/** The live policy: a uniform holdout with probability HOLDOUT_SHARE, Thompson sampling otherwise. `propensity` is
 *  the probability that this mixed policy shows `arm` in the current state (logged for offline evaluation). */
export function assignArm(stats: ArmStats[], rand: () => number = Math.random): { arm: string; policy: AskPolicy; propensity: number } {
  const arms = Object.keys(ARMS)
  const pTs = thompsonProbabilities(stats, 400, rand)
  const holdout = rand() < HOLDOUT_SHARE
  const arm = holdout ? arms[Math.min(arms.length - 1, Math.floor(rand() * arms.length))] : chooseArm(stats, rand)
  const propensity = HOLDOUT_SHARE / arms.length + (1 - HOLDOUT_SHARE) * pTs[arm]
  return { arm, policy: holdout ? 'holdout' : 'thompson', propensity: Math.round(propensity * 10000) / 10000 }
}
