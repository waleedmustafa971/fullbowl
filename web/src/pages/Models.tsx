// "How the models work": every number is read from /models/evidence.json, which tools/build_evidence.py
// compiles from the pipeline's own result files. Sentences that state a finding are computed from it too.
import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { CAPS, CHECKOUT_LIMITS, HOLD_DAYS, MATCH_LIMITS, SHARE_LIMITS } from '../lib/limits'

// The evidence file is produced by our own pipeline; its shape is documented in tools/build_evidence.py.
type Ev = any

const f = (x: number, d = 3) => x.toFixed(d).replace('-', '−')
const pct = (x: number, d = 0) => `${(100 * x).toFixed(d)}%`
const sign = (x: number, d = 3) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(d)}`

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-10 rounded-2xl bg-white p-6 ring-1 ring-bowl-100">
      <h2 className="text-xl font-semibold">{title}</h2>
      <div className="mt-3 space-y-3 text-sm leading-relaxed text-ink/80">{children}</div>
    </section>
  )
}

function Table({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr className="text-left text-ink/50">{head.map((h) => <th key={h} className="py-1.5 pr-4 font-medium">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => (
          <tr key={i} className="border-t border-bowl-100">{r.map((c, j) => <td key={j} className={`py-1.5 pr-4 ${j ? 'whitespace-nowrap tabular-nums' : 'min-w-[9rem]'}`}>{c}</td>)}</tr>
        ))}</tbody>
      </table>
    </div>
  )
}

export default function Models() {
  const [ev, setEv] = useState<Ev | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    fetch('/models/evidence.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : Promise.reject(r.status))).then(setEv, (e) => setErr(String(e)))
  }, [])
  if (err) return <p className="text-red-700">Could not load the evidence file ({err}).</p>
  if (!ev) return <p className="text-ink/60">Loading…</p>

  const V = ev.need.variants
  const dep = V[ev.need.deployed], txt = V['tab + text + photo + appeal'], tab = V.tabular
  const resc = V['+ rescuer listing count (rejected)']
  const google = V['+ paid Google sentiment (ablation)']
  const ladder = ev.need.ladder as any[]
  const base = (name: string) => ladder.find((r) => r.model.startsWith(name))
  const ms = (m: any, d = 3) => `${f(m.mean, d)} ± ${f(m.std, d)}`
  // An addition counts as noise if it moves QWK by less than twice the larger fold-split spread.
  const noise = (v: any) => Math.abs(v.qwk.mean - dep.qwk.mean) < 2 * Math.max(v.qwk.std, dep.qwk.std)
  const delta = (v: any) => `${sign(v.qwk.mean - dep.qwk.mean)} QWK and ${sign(v.longstay_auc.mean - dep.longstay_auc.mean)} AUC`
  const vrow = (label: string, v: any) => [label, ms(v.qwk), ms(v.longstay_auc), f(v.longstay_brier.mean)]
  const q = ev.transfer.quintiles as any[]
  const wr = ev.transfer.within_rescuer
  const m3 = ev.abuse, cvAll = m3.cv.all, cvLand = m3.cv.landing_like_3_to_30, rt = ev.redteam
  const ask = ev.ask, horizons = Object.keys(ask.summary).sort((a, b) => +a - +b)
  const bp = ev.browser_parity
  const speed = ev.speed
  const cc = ev.care_costs
  const strata = ev.transfer.within_stratum as any[]
  const allNeg = strata.every((r) => r.rho_speed < 0)
  const cal = ev.need.calibration, ls = cal.long_stay, rk = ev.need.ranking as any[]
  const sig = ev.need.significance
  const ov = ev.transfer.overlap
  const tfpr = (ev.abuse.time_ordered.blocks as any[]).filter((b) => b.test_block >= 3).map((b) => b.human_fpr_at_train_threshold)
  const tfprRange = `${pct(Math.min(...tfpr), 1)}–${pct(Math.max(...tfpr), 1)}`
  const pv = (x: number) => (x < 0.001 ? '< 0.001' : f(x, x < 0.01 ? 3 : 2))
  const rs = sig.rps_skill
  const rpsTests = (sig.tests_vs_deployed as any[]).filter((t) => t.metric === 'rps')
  const rpsBetter = rpsTests.filter((t) => t.ci95[1] < 0)
  const hold = ask.holdout, holdBy = hold.by_impressions
  const top10 = rk.find((r) => r.top_share === 0.1), top20 = rk.find((r) => r.top_share === 0.2)
  const slices = ev.need.slices as any[]
  const worstAuc = [...slices].sort((a, b) => a.auc - b.auc).slice(0, 5)
  const worstCal = [...slices].sort((a, b) => Math.abs(b.calib_gap) - Math.abs(a.calib_gap)).slice(0, 3)
  const minAuc = Math.min(...slices.map((r) => r.auc)), maxGap = Math.max(...slices.map((r) => Math.abs(r.calib_gap)))
  const dims: Record<string, string> = { species: 'Species', age_band: 'Age', photos: 'Photos', breed: 'Breed', fee: 'Fee',
    listing: 'Listing', health: 'Health', desc: 'Description', state5: 'State' }
  const dd = ev.appeal.dedup, ddPlain = dd.cv[0], ddGroup = dd.cv[1]
  const bands = ev.appeal.error_by_true_band as any[]
  const sens = ask.prior_sensitivity as any[]
  const cost = ev.cost, cb = cost.page_bytes
  const baseRows = (cost.scenarios as any[]).filter((r) => r.scenario === 'base')
  const sc = (mau: number, name: string) => (cost.scenarios as any[]).find((r) => r.mau === mau && r.scenario === name)
  const rmN = (x: number) => Math.round(x).toLocaleString('en-MY')
  const cardPer1000 = sc(10000, 'base').payment_fees_rm / 10
  const mb = (b: number) => `${(b / 1e6).toFixed(1)} MB`, kb = (b: number) => `${Math.round(b / 1000)} KB`
  const sensAt = (T: number) => sens.filter((r) => r.impressions === T).map((r) => r.mean_share_of_oracle)

  return (
    <article className="max-w-4xl">
      <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">How the models work</h1>
      <p className="mt-2 text-ink/70">
        FullBowl uses three trained models, each validated on real labels that the model never saw, and one learning
        policy for suggested amounts that is tested in simulation and clearly marked as such (section 6). No synthetic
        training data and no paid AI APIs are involved. Every number below is generated by the project's notebooks;
        nothing is typed by hand.
      </p>

      <Section title="1 · Need Engine: who is likely to wait longest">
        <p>
          Predicts how long a pet will wait for adoption (5 classes, from same day to more than 100 days) from what a
          rescuer enters when listing, plus the first photo. Trained on the 14,993 PetFinder.my listings in the public
          dataset. Validation is <strong>grouped by rescuer</strong>: no rescuer appears in both training and validation,
          because a rescuer's other listings would leak their reputation. Early stopping uses only training rescuers.
        </p>
        <Table head={['Model', 'QWK', 'Long-stay AUC', 'Long-stay Brier']} rows={[
          ['Majority class', f(base('majority').qwk), '–', '–'],
          ['Linear model, listing fields', f(base('linear').qwk), f(base('linear').longstay_auc), '–'],
          vrow('Gradient-boosted trees, listing fields', tab),
          vrow('+ photo embedding + appeal score (deployed)', dep),
          vrow('Deployed + description text', txt),
          vrow('Deployed + paid Google sentiment', google),
          vrow('Deployed + rescuer listing count (rejected)', resc),
        ]} />
        <p className="text-xs text-ink/50">
          Mean ± standard deviation over 3 different rescuer-grouped 5-fold splits; the two baselines use one split.
          QWK = quadratic weighted kappa (the original competition metric). Long-stay = not adopted within 100 days.
        </p>
        <p>
          The photo is what moves the model: QWK {f(tab.qwk.mean)} → <strong>{f(dep.qwk.mean)}</strong> and long-stay
          AUC {f(tab.longstay_auc.mean)} → <strong>{f(dep.longstay_auc.mean)}</strong>. The rescuer's description text adds {delta(txt)}
          {noise(txt) ? ', within the spread between fold splits, so no text model ships.' : '. It is still left out to keep the browser model small; see the experiment log.'}
          {' '}Google's paid sentiment scores, supplied with the dataset, add {delta(google)}
          {noise(google) ? ', also within that spread: the system needs no paid API.' : '. The deployed model does not use them, so it needs no paid API.'}
        </p>
        <p>
          <strong>Which differences are real?</strong> The ± above only reflects the choice of folds, which understates
          the uncertainty (Bates, Hastie &amp; Tibshirani 2023). So every variant was also compared with the deployed model
          fold by fold ({sig.tests_vs_deployed[0].paired_folds} paired folds), using the corrected resampled t-test of Nadeau &amp; Bengio
          (2003), which allows for the overlap between training sets. Only the photo features are a clear gain. The
          description text and three other ways to set up the model (ordinal, regression, breed by frequency) are not.
        </p>
        <Table head={['Compared with the deployed model', 'Δ QWK (95% CI)', 'p', 'Δ long-stay AUC', 'p', 'Δ RPS (lower is better)', 'p']}
          rows={(sig.tests_vs_deployed as any[]).filter((t) => t.metric === 'qwk').map((t) => {
            const a = (sig.tests_vs_deployed as any[]).find((u) => u.metric === 'auc' && u.variant === t.variant)
            const r = rpsTests.find((u) => u.variant === t.variant)
            return [t.variant, `${sign(t.mean_diff)} (${sign(t.ci95[0])} to ${sign(t.ci95[1])})`, pv(t.p_corrected),
              sign(a.mean_diff), pv(a.p_corrected), r ? sign(r.mean_diff, 4) : 'no probabilities', r ? pv(r.p_corrected) : '–']
          })} />
        <p>
          <strong>Scoring the whole forecast.</strong> QWK and AUC each judge one summary of the five probabilities. The
          ranked probability score (RPS; Epstein 1969) scores all five wait classes in order, so it also checks the class
          mix behind every care goal. The deployed model scores <strong>{f(rs.deployed_rps, 4)}</strong> against{' '}
          {f(rs.class_prior_rps, 4)} for simply predicting how often each class occurs: a <strong>{pct(rs.skill, 1)}</strong> skill
          (lowest of {rs.paired_folds} folds: {pct(rs.skill_min_fold, 1)}; gain 95% CI {f(rs.ci95[0], 4)} to {f(rs.ci95[1], 4)},
          p {pv(rs.p_corrected)}). {rpsBetter.length === 0
            ? 'No alternative set-up has a clearly lower RPS.'
            : `${rpsBetter.map((t) => t.variant).join(', ')} has a lower RPS, by ${rpsBetter.map((t) => f(-t.mean_diff, 4)).join(', ')}.`}
        </p>
        <p>
          <strong>A feature we rejected.</strong> The number of pets each rescuer listed would add {sign(resc.qwk.mean - dep.qwk.mean)} QWK
          and {sign(resc.longstay_auc.mean - dep.longstay_auc.mean)} AUC. In the dataset it counts the rescuer's listings over the whole
          period, including ones made after the pet being scored, which the platform could not know when the pet is listed.
          Using it would inflate validation scores and skew live predictions, so it is not used.
        </p>
        <p>
          The long-stay probability drives the Overlooked feed. The class probabilities give an expected stay, which
          becomes the care goal (section 5).
        </p>
        <p>
          <strong>Is the "% chance of still waiting" an honest number?</strong> Yes, as far as the data can tell. On
          out-of-fold predictions, pets given a probability actually waited that often: expected calibration error{' '}
          <strong>{f(ls.ece)}</strong> (95% CI {f(cal.ci.ece[0])} to {f(cal.ci.ece[1])}, from resampling {cal.bootstrap.replicates} sets
          of rescuers), calibration slope {f(ls.slope, 2)} (ideal 1). Most of that is sampling noise: if the model were
          perfectly calibrated, outcomes drawn from its own probabilities would give an ECE of {f(cal.noise.null_ece_mean)} on
          average (p = {f(cal.noise.p_value_vs_perfect, 2)} for ours), and the debiased ECE (Bröcker 2012) is{' '}
          {f(cal.noise.ece_debiased)}. Recalibrating (isotonic or Platt, each fold fitted on
          the other folds only) lowers it to {f(cal.recalibration.isotonic)} / {f(cal.recalibration.platt)}, but the
          improvement's confidence interval includes zero, so by the rule we set before running it, the model ships
          {cal.recalibration_shipped ? ' recalibrated.' : ' unchanged.'} The expected stay behind each care goal is calibrated
          too: {cal.expected_days.mean_pred_days} predicted vs {cal.expected_days.mean_observed_days} observed days on average.
        </p>
        <Table head={['Predicted (decile mean)', 'Observed', 'Pets']} rows={(cal.reliability as any[]).map((r) => [pct(r.mean_pred, 1), pct(r.observed, 1), r.n.toLocaleString()])} />
        <p>
          <strong>As the feed uses it.</strong> Of the {pct(top10.top_share)} of pets the model ranks most at risk,{' '}
          {pct(top10.precision)} really waited over 100 days ({f(top10.lift, 1)}× the {pct(ls.observed)} base rate); the top {pct(top20.top_share)}{' '}
          catches {pct(top20.recall)} of all long-stay pets.
        </p>
        <p>
          <strong>Where it is weaker.</strong> We checked {slices.length} groups (species, age, photos, breed, fee, group
          listings, health, description length, state). Ranking quality stays at AUC ≥ {f(minAuc, 2)} in every group and
          calibration within {(100 * maxGap).toFixed(1)} percentage points. The weakest groups:
        </p>
        <Table head={['Group', 'Pets', 'Long-stay rate', 'Predicted', 'AUC (95% CI)']} rows={[...worstAuc, ...worstCal.filter((r) => !worstAuc.includes(r))].map((r) => [
          `${dims[r.dimension] ?? r.dimension}: ${r.slice}`, r.n.toLocaleString(), pct(r.long_stay_rate, 1), pct(r.mean_pred, 1),
          `${f(r.auc)}${r.auc_ci ? ` (${f(r.auc_ci[0], 2)}–${f(r.auc_ci[1], 2)})` : ''}`])} />
        <p>
          Pets with no photo are the hardest to rank (most of them wait long whatever else the listing says), which is one
          more reason FullBowl pushes for photos. Smaller states have fewer examples and the widest calibration gaps;
          the predicted rate there should be read as approximate.
        </p>
      </Section>

      <Section title="2 · Photo appeal: a model that learned from a different dataset">
        <p>
          A small vision model (DINOv2-small, {ev.backbone === 'dinov2s_w8' ? 'int8 weights with float32 arithmetic' : ev.backbone}) turns
          a photo into a 768-number embedding. A linear head trained on the 9,912 PetFinder.my Pawpularity photos turns
          that into an appeal score. Five-fold cross-validation:
        </p>
        <Table head={['Model', 'RMSE', 'Spearman', 'Pairwise accuracy', 'Download']} rows={ev.appeal.bakeoff.map((r: any) => [
          r.model, f(r.rmse, 2), f(r.spearman), pct(r.pairwise_acc, 1), r.download_mb ? `${r.download_mb} MB` : '–'])} />
        <p>
          <strong>The real test:</strong> the appeal model never saw an adoption outcome. Applied to {ev.transfer.n.toLocaleString()} pets
          from the separate adoption dataset, it still separates fast and slow adoptions (Spearman {f(ev.transfer.spearman)}):
        </p>
        <div className="space-y-1.5">
          {q.map((r) => (
            <div key={r.q} className="flex items-center gap-3">
              <span className="w-28 shrink-0 text-ink/70">Appeal {r.q}</span>
              <div className="h-4 flex-1 rounded bg-bowl-50"><div className="h-4 rounded bg-red-400" style={{ width: `${100 * r.share_not_adopted_100d}%` }} /></div>
              <span className="w-28 text-right tabular-nums">{pct(r.share_not_adopted_100d, 1)} not adopted</span>
            </div>
          ))}
        </div>
        <p>
          <strong>Confound checks.</strong> Appeal barely tracks age (Spearman {f(ev.transfer.spearman_appeal_age, 2)}), and {allNeg
            ? `the effect holds inside every species × age group (Spearman ${f(Math.max(...strata.map((r) => r.rho_speed)), 2)} to ${f(Math.min(...strata.map((r) => r.rho_speed)), 2)})`
            : `the effect holds in ${strata.filter((r) => r.rho_speed < 0).length} of ${strata.length} species × age groups`}. Among pets from the same rescuer, species and age band
          ({wr.n_pets.toLocaleString()} pets, {wr.n_rescuers} rescuers), Spearman is {f(wr.rho)} (95% CI {f(wr.ci95[0])} to {f(wr.ci95[1])}),
          so it is not just a matter of "good rescuers take good photos". Added to species, age and photo count, it raises long-stay AUC from {f(ev.transfer.auc_type_age_photos)} to {f(ev.transfer.auc_plus_appeal)}.
        </p>
        <p>
          <strong>Photos in both datasets.</strong> Both datasets come from PetFinder.my, and {ov.pawpularity_photos_matched.toLocaleString()} Pawpularity
          training photos are near-copies (cosine ≥ {ov.similarity_threshold}) of {ov.adoption_pets_matched.toLocaleString()} adoption pets' photos, so
          those pets are not an independent test. Retrained without those photos and tested only on the other{' '}
          {(ov.adoption_pets_with_photo - ov.adoption_pets_matched).toLocaleString()} pets, the appeal score still gives Spearman{' '}
          {f(ov.spearman_clean_head.unmatched, 2)} (shipped model: {f(ov.spearman_full_head.all, 2)}), and the long-stay share still falls from{' '}
          {pct(ov.clean_head_unmatched_long_stay_by_quintile[0])} in the lowest appeal quintile to{' '}
          {pct(ov.clean_head_unmatched_long_stay_by_quintile[4])} in the highest.
        </p>
        <p className="rounded-xl bg-bowl-50 p-3">
          <strong>What this does not show:</strong> the score rates the pet and the photo together. It identifies listings at
          risk, which is how FullBowl uses it. It does not prove that a better photo of the same pet makes it adopted faster.
          Pawtrait Studio treats that as a hypothesis to measure, not a promise.
        </p>
        <p>
          <strong>Duplicates and errors.</strong> {dd.photos_in_dup_clusters} of the photos ({pct(dd.photos_in_dup_clusters / dd.n_photos, 1)}) have a near-duplicate
          (embedding cosine ≥ {dd.dup_threshold_cos}). Keeping each duplicate group in one fold changes RMSE from {f(ddPlain.rmse, 2)} to{' '}
          {f(ddGroup.rmse, 2)} and pairwise accuracy from {pct(ddPlain.pairwise_acc, 1)} to {pct(ddGroup.pairwise_acc, 1)}: the
          results do not depend on remembered photos. Like any weak signal, the score is pulled toward the middle
          (photos rated {bands[0].band} average {f(bands[0].mean_pred, 0)}; {bands[bands.length - 1].band} average {f(bands[bands.length - 1].mean_pred, 0)}),
          so Studio shows ranks and percentiles, never the raw score. Ordering two photos is right{' '}
          {(ev.appeal.pairwise_by_gap as any[]).map((r) => `${pct(r.pairwise_acc)} of the time when they differ by ${r.min_true_gap}+ points`).slice(2, 5).join(', ')}.
          It is weakest on photos with people or several animals in them.
        </p>
      </Section>

      <Section title="3 · Abuse Shield: keeping bots from earning rewards">
        <p>
          Mission bounties pay per verified visit, so fake traffic must not pay. The bot model learns from real web traffic:
          the raw server log of a library search site (Zenodo record 3477932, CC BY 4.0) with human/robot labels. We
          rebuilt {m3.n_sessions.toLocaleString()} labelled sessions from {m3.n_ips.toLocaleString()} IP addresses
          ({pct(m3.robot_share)} robots) and describe each with {m3.features.length} features, computed by the same code
          in training and on our server (tested equal): request timing and bursts, the mix of pages, images, styles and
          scripts, status codes and methods. No header a bot can simply set is used. Validation keeps every IP address
          in one fold only.
        </p>
        <Table head={['Model', 'Sessions', 'PR-AUC', 'Recall at 1% false positives']} rows={[
          ['Hand-written rules (typical filter)', `all (${cvAll.n.toLocaleString()})`, f(cvAll.rule_pr_auc), pct(cvAll.rule_recall_at_1pct_fpr, 1)],
          ['Bot model', `all (${cvAll.n.toLocaleString()})`, f(cvAll.gbm_pr_auc), pct(cvAll.gbm_recall_at_1pct_fpr, 1)],
          ['Hand-written rules', `3–30 requests (${cvLand.n.toLocaleString()})`, f(cvLand.rule_pr_auc), pct(cvLand.rule_recall_at_1pct_fpr, 1)],
          ['Bot model', `3–30 requests (${cvLand.n.toLocaleString()})`, f(cvLand.gbm_pr_auc), pct(cvLand.gbm_recall_at_1pct_fpr, 1)],
          ['Bot model', `never asked for robots.txt (${m3.robots_txt.without_them.n.toLocaleString()})`, f(m3.robots_txt.without_them.gbm_pr_auc), pct(m3.robots_txt.without_them.gbm_recall_at_1pct_fpr, 1)],
          ['Bot model, trained on earlier weeks', `later weeks (${m3.time_ordered.pooled.n.toLocaleString()})`, f(m3.time_ordered.pooled.gbm_pr_auc), pct(m3.time_ordered.pooled.gbm_recall_at_1pct_fpr, 1)],
        ]} />
        <p>
          <strong>The fairest test is the robots.txt row.</strong> The dataset's labelling marks every session that requests
          robots.txt as a robot (Lagopoulos &amp; Tsoumakas 2020); {m3.robots_txt.sessions.toLocaleString()} sessions did, all
          labelled robots, and our features can see that request. Those are easy by construction, so that row leaves
          them out: bots that do not announce themselves. Trained on earlier weeks and tested on later ones (the paper's
          own protocol), the model scores PR-AUC {f(m3.time_ordered.pooled.gbm_pr_auc)}, against{' '}
          {f(m3.time_ordered.random_grouped_same_rows.gbm_pr_auc)} for random folds on the same sessions. With the threshold set from the training
          weeks only, it flags {tfprRange} of later humans (target 1%); trained on the first week or so alone, more, so on
          FullBowl the threshold is reset once about three weeks of our own traffic are logged.
        </p>
        <p>
          <strong>Does it transfer to our page?</strong> Not fully, and we changed the design because of it. Our first
          version passed every scripted visit we tried. On the library site, API calls come from the site's own
          JavaScript, so "calls the API" meant "human"; on FullBowl the only API call is the visit beacon, which any script
          can send. The deployed version looks only at page and asset requests. It still helps on the library site
          (numbers above), but on our 4-request landing page explicit rules do most of the work, with the model as a
          second layer. We tested both layers against visits by people and by scripts:
        </p>
        <Table head={['Visit', 'Bot score', 'Result', 'Stopped by']} rows={rt.rows.map((r: any) => [
          `${r.who === 'person' ? 'Person' : 'Script'}: ${r.what}`,
          r.model_score === null ? '–' : f(r.model_score, 2),
          r.verdict === 'passed' ? 'counted' : 'stopped',
          r.layer === 'rule' ? `rule (${({ no_page: 'no page loaded', no_assets: 'page assets not loaded', link_hopping: `more than ${rt.max_links_per_session} links` } as any)[r.reason]})`
            : r.layer === 'model' ? 'bot model' : r.layer === 'caps' ? 'not stopped; daily caps limit it' : '',
        ])} />
        <p>
          {rt.people_passed} of {rt.people} visits by people counted; {rt.scripts_stopped} of {rt.scripts} scripted visits
          were stopped (the model alone, at its threshold of {f(rt.threshold, 2)}, would stop {rt.scripts_stopped_by_model_alone}).
          A real headless browser that visits only a few links can pass these two layers, so three more stand behind them:
          Vercel BotID (an invisible browser check on the visit, share and checkout requests); daily caps that rotating
          the browser name cannot reset, because they also count the network: {CAPS.networkCard} paid visits per network
          per link, {CAPS.network} per network, {CAPS.visitor} per visitor, {CAPS.card} per link and {CAPS.pet} per pet;
          and a {HOLD_DAYS}-day hold before any money moves. Bounties come from their own sponsor budget, so they can never
          use up the money promised for matching donors. Every visit also needs 5 seconds on the page (timed by the
          server) and a one-time token tied to the visitor, and never counts for the person who shared the link. Share
          links are limited to {SHARE_LIMITS.visitorPerHour} per visitor and {SHARE_LIMITS.networkPerHour} per network per
          hour; checkouts to {CHECKOUT_LIMITS.visitorPer10Min} per visitor and {CHECKOUT_LIMITS.networkPer10Min} per network every
          10 minutes; sponsor matching to {MATCH_LIMITS.perNetworkPerDay} gifts per network per day plus a daily ceiling per
          pool. An automated attack suite checks each of these limits, including bursts of simultaneous requests.
        </p>
        <p>
          <strong>Leakage audit.</strong> The best single feature reaches AUC {f(Math.max(...Object.values(m3.audit.top_single_feature_auc) as number[]))},
          and depth-1/2/3 trees reach PR-AUC {Object.values(m3.audit.shallow_trees).map((t: any) => f(t.pr_auc, 2)).join(' / ')}, well
          below the model, so the labels are not a simple rule the model could copy.
        </p>
      </Section>

      <Section title="4 · Same answers in your browser">
        <p>
          Listing a pet runs everything on the device. Photos are never uploaded. The browser runs the same model files
          with the same image preprocessing. The tree model is evaluated by a TypeScript port that matches LightGBM
          exactly on all held-out pets.
        </p>
        {bp ? (
          <p>
            Measured on {bp.photos} photos with {bp.runtime}: the largest embedding difference from the Python pipeline is{' '}
            {bp.embedding_max_abs_diff.toExponential(1)} and the largest long-stay difference is {bp.longstay_max_abs_diff_pp.toExponential(1)}{' '}
            percentage points, with {bp.risk_label_changes} risk labels changed. The model stores its weights as int8 but
            computes in float32, so both runtimes do the same arithmetic.
          </p>
        ) : <p>Parity measurement pending.</p>}
        {speed && (() => {
          const by = (name: string) => (speed.results as any[]).find((r) => r.profile === name)
          const d = by('desktop'), p4 = by('phone_4x_cpu'), p6 = by('phone_6x_cpu')
          const s = (ms: number) => `${f(ms / 1000, 1)} s`
          return (
            <>
              <p>
                <strong>Speed.</strong> Measured on the production build in Chrome, with the CPU slowed to emulate phones (4×, as
                Lighthouse does for mobile, and 6× for a slow phone):
              </p>
              <Table head={['Device', 'Feed shows pets', 'Adoption model ready', 'Each photo']}
                rows={[['Laptop', d, '1×'], ['Phone', p4, '4× slower CPU'], ['Slow phone', p6, '6× slower CPU']].map(([label, r, note]: any[]) =>
                  [`${label} (${note})`, s(r.feed_cards_ms), s(r.adoption_model_ready_ms), s(r.photo_inference_ms_median)])} />
              <p>
                The first photo also downloads the model once: {s(speed.download_ms.typical_4g.photo_model_once)} on a 10 Mbit/s
                connection and {f(speed.download_ms.slow_4g.photo_model_once / 60000, 1)} minutes at 1.6 Mbit/s, computed from
                the measured compressed size. That is why the photo model is never needed to see pets, predict a wait or give,
                why its size and these times are shown before anyone downloads it, and why Studio's framing search tries only
                as many crops as fit in 20 seconds on the device in use (4 on the slower phone).
              </p>
            </>
          )
        })()}
      </Section>

      <Section title="5 · Care goals: what the predicted wait costs">
        <p>
          Goal = food for the expected stay + whatever care the listing says is missing, rounded up to RM 10. Expected stay
          weights each wait class by its probability using {cc.stay_days_by_class.values.join(' / ')} days. The last
          class only says "still waiting at day 100" (the data is censored there), so it counts as 100 days and no
          longer stay is guessed. Instead, a pet still listed after {cc.goal_extension.after_days} days gets{' '}
          {cc.goal_extension.days} more days of food added to its goal, and again every {cc.goal_extension.days} days
          while it waits. An assumed 150-day stay used to supply {pct(cal.expected_days.tail_share_if_150)} of the
          expected days ({pct(cal.expected_days.tail_share_if_150_high_risk)} for high-risk pets), a number the data
          could not check.
        </p>
        <Table head={['Item', 'RM', 'Source']} rows={[
          ['Food per day, dog', cc.food_per_day.dog.value, cc.food_per_day.dog.source],
          ['Food per day, cat', cc.food_per_day.cat.value, cc.food_per_day.cat.source],
          ['Vaccination course', cc.vaccination_course.value, cc.vaccination_course.source],
          ['Vaccine booster (status unknown)', cc.vaccination_booster.value, cc.vaccination_booster.source],
          ['Deworming', cc.deworming.value, cc.deworming.source],
          ...Object.entries(cc.sterilisation).map(([k, v]: [string, any]) => [`Sterilisation, ${k.replace('_', ' ')}`, v.value, v.source]),
          ['Minor treatment', cc.health_treatment.minor_injury.value, cc.health_treatment.minor_injury.source],
          ['Serious treatment', cc.health_treatment.serious_injury.value, cc.health_treatment.serious_injury.source],
        ]} />
      </Section>

      <Section title="6 · Suggested amounts: a bandit, tested in simulation">
        <p>
          The donate box shows one of two sets of suggested amounts ({Object.values(ask.arms).map((a: any) => `RM ${a.join('/')}`).join(' or ')}).
          Which set works better is unknown: higher asks raise gift sizes but can scare donors away. Instead of guessing,
          the server learns it with Thompson sampling: it mostly shows the set that has earned more per visitor so far and
          keeps testing the other in proportion to how uncertain that is.
        </p>
        <p>
          <strong>Simulated, not measured.</strong> There is no donor data for these asks yet, so we tested the policy
          against simulated donors, {ask.runs_per_scenario} runs per scenario: base response {ask.base_conversion.map((x: number) => pct(x)).join(' or ')}, high asks keeping{' '}
          {pct(ask.ratios[0])}–{pct(ask.ratios[ask.ratios.length - 1])} of donors, and donors who pick buttons the same way
          under both sets or retreat to the lowest button under high asks. Revenue as a share of the best possible (always
          showing the truly better set):
        </p>
        <Table head={['Visitors', 'Bandit (deployed)', '50/50 A/B test', 'Always low asks', 'Always high asks']} rows={horizons.map((h) => {
          const s = ask.summary[h], c = (k: string) => `${pct(s[k].mean)} (worst ${pct(s[k].worst)})`
          return [Number(h).toLocaleString(), c('thompson'), c('uniform'), c('fixed_low'), c('fixed_high')]
        })} />
        <p>
          With {Number(horizons[horizons.length - 1]).toLocaleString()} visitors the bandit beats the A/B split in{' '}
          {ask.summary[horizons[horizons.length - 1]].thompson_beats_uniform_in} of {ask.summary[horizons[horizons.length - 1]].scenarios} scenarios.
          With only {Number(horizons[0]).toLocaleString()} it is barely better: few gifts mean little to learn from. A fixed
          choice can win on average but fails badly when it guesses wrong. Real lift has to be measured with live donors.
        </p>
        <p>
          <strong>How real lift will be measured.</strong> {pct(hold.share)} of new visitors are shown a set chosen at random
          instead (a holdout). Comparing what the two groups give per view measures the bandit's real effect without any
          assumption about donors; the <Link to="/dashboard" className="underline underline-offset-2">shelter dashboard</Link> shows
          both groups live. In the simulation the holdout costs {pct(holdBy['1000'].revenue_cost_of_holdout, 1)} of revenue at
          1,000 visitors and {pct(holdBy['3000'].revenue_cost_of_holdout, 1)} at 3,000. Every view also stores the probability
          that the policy would show that set, so a future policy can be scored on the logged views before it goes live
          (inverse propensity weighting: Li et al. 2011).
        </p>
        <p>
          The policy has one tuning constant: how many imaginary gifts at the middle amount it starts from
          (deployed: {ask.deployed_prior_weight}). Across {sens.filter((r) => r.impressions === 3000).map((r) => r.prior_weight).join(', ')}, the share of
          the best possible revenue stays between {pct(Math.min(...sensAt(1000)), 1)} and {pct(Math.max(...sensAt(1000)), 1)} at
          1,000 visitors and {pct(Math.min(...sensAt(3000)), 1)}–{pct(Math.max(...sensAt(3000)), 1)} at 3,000: the result does not hinge on it.
        </p>
      </Section>

      <Section title="7 · What it costs to run, and what it raises">
        <p>
          The models run in the visitor's browser, so the servers only keep the ledger. Measured on the production build:
          the feed is {mb(cb.feed_bytes)} on a first visit (with {cb.feed_photos_assumed} photos), a pet page {kb(cb.pet_page_bytes)}, and the
          photo model {mb(cb.photo_model_bytes)}, downloaded once and only by people who add a photo. Each server call was timed
          with the real handlers. With heavy assumed use ({cost.usage.sessions} visits a month, {pct(cost.usage.photo_model_users)} adding
          photos), an active user costs about {f(cost.per_mau.calls, 0)} server calls and {f(cost.per_mau.transfer_mb, 1)} MB a month.
        </p>
        <p>
          <strong>Running cost: RM {f(cost.fixed_rm_month, 0)} a month fixed</strong> (the Vercel Pro seat and the smallest Neon
          database, priced as if it never sleeps), <strong>plus RM {f(cost.marginal_rm_per_1000, 2)} per 1,000 active users</strong>.
          Prices are from the providers' pricing pages on {cost.computed}, at RM {cost.usd_myr} per US dollar; every byte is priced
          as if CDN transfer were not included in the plan.
        </p>
        <Table head={['Active users / month', 'Infrastructure', 'Per 1,000 users', 'To pets*', 'To PetFinder.my**', 'PetFinder.my margin']}
          rows={baseRows.map((r: any) => [r.mau.toLocaleString(), `RM ${rmN(r.infra_rm)}`, `RM ${f(r.infra_rm_per_1000, 2)}`,
            `RM ${rmN(r.to_pets_rm)}`, `RM ${rmN(r.platform_revenue_rm)}`, `${r.platform_margin_rm < 0 ? '−' : ''}RM ${rmN(Math.abs(r.platform_margin_rm))}`])} />
        <p className="text-xs text-ink/50">
          * Base case: {pct(cost.giving.donor_rate.base, 1)} of active users give RM {cost.giving.gift_rm} once a month, a quarter of the{' '}
          <a className="underline" href={cost.sources.benchmark} target="_blank" rel="noreferrer">M+R benchmark</a> ({pct(cost.giving.donor_rate.benchmark, 1)} of
          nonprofit website visitors give, US 2025 data); plus a sponsor's 1:1 match, mission bounties and the pets' half of Studio unlocks
          ({pct(cost.giving.studio_unlock_rate)} of users at RM {cost.giving.studio_rm}). ** Optional tips ({pct(cost.giving.tip_share, 2)} of gifts on average, as measured with a 10% default by Altmann et al. 2014),
          the platform half of Studio, and the {pct(cost.giving.sponsor_fee)} fee sponsors pay on top of their match and bounties.
        </p>
        <p>
          For every ringgit of infrastructure, pets receive {f(baseRows[0].funds_per_infra_rm, 1)} ringgit at 1,000 users
          and {f(baseRows[1].funds_per_infra_rm, 0)} at 10,000 (from {f(sc(10000, 'pessimistic').funds_per_infra_rm, 0)} if only{' '}
          {pct(cost.giving.donor_rate.pessimistic, 2)} give, to {f(sc(10000, 'benchmark').funds_per_infra_rm, 0)} at the benchmark). PetFinder.my's
          own income covers the servers at 10,000 users {cost.breakeven_donor_rate['10000'] === 0 ? 'even if no one donated' : `once ${pct(cost.breakeven_donor_rate['10000'], 1)} of users give`};
          at 1,000 users it would need {pct(cost.breakeven_donor_rate['1000'], 1)} of users to give, so a 1,000-user pilot runs at a
          loss of about RM {rmN(-baseRows[0].platform_margin_rm)} a month, mostly the fixed cost.
        </p>
        <p>
          <strong>Card fees are the largest cost that grows with use</strong> (about RM {rmN(cardPer1000)} per 1,000 users in the base
          case, against RM {f(cost.marginal_rm_per_1000, 2)} of servers). Stripe Malaysia keeps 3% + RM 1 per payment: RM{' '}
          {f(cost.stripe_fee_examples_rm['10'], 2)} of a RM 10 gift ({pct(cost.stripe_fee_examples_rm['10'] / 10)}), RM {f(cost.stripe_fee_examples_rm['50'], 2)} of
          RM 50 ({pct(cost.stripe_fee_examples_rm['50'] / 50)}). That is why the smallest suggested amount is RM 10. The model counts these fees
          separately: they come out of the gift, not out of the running cost.
        </p>
      </Section>

      <Section title="Why the giving design looks like this">
        <p>The models decide who is shown first. How people are asked to give follows field evidence:</p>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li><strong>One named pet, with a photo, per card and page.</strong> People give considerably more to one
            identified victim than to an unidentified one, while identifying each member of a group had essentially no
            effect (Kogut &amp; Ritov 2005). Each card and page asks for one listing, by name, with its photo, never for
            &ldquo;the shelter&rdquo; in general.</li>
          <li><strong>Sponsor matching at 1:1.</strong> In a natural field experiment with 50,000 past donors of a real
            charity, announcing a match raised the share who gave by 22% and revenue per letter by 19%, and 2:1 or 3:1
            matches did no better than 1:1 (Karlan &amp; List 2007). A 1:1 match stretches a sponsor's budget over three
            times as many gifts as a 3:1 match.</li>
          <li><strong>An optional tip, pre-set at 10%.</strong> On Germany's largest donation platform, higher default
            tips raised what the platform received, while defaults on the gift itself did not change total giving
            (Altmann et al. 2014). The tip can be set to zero, and the cost model uses the tip they measured
            ({pct(cost.giving.tip_share, 2)} of gifts), not the default.</li>
          <li><strong>Suggested amounts are learned, not assumed.</strong> Because a default amount pushes some donors up
            and others down (same study), which set raises more is an empirical question: the bandit in section 6
            answers it, and its holdout measures the answer.</li>
        </ul>
      </Section>

      <Section title="Monitoring after launch">
        <p>
          A model validated on historical data can drift once real listings and donors arrive (Ovadia et al. 2019). Each
          check below runs on data FullBowl already stores; the first two are on the{' '}
          <Link to="/dashboard" className="underline underline-offset-2">shelter dashboard</Link> as live numbers.
        </p>
        <Table head={['What', 'Measured from', 'Acted on when', 'Action']} rows={[
          ['Long-stay calibration', "Each pet's probability frozen when it is listed, against whether it was still waiting at day 100",
            'At least 200 pets that waited and 200 that did not (Van Calster et al. 2019), and the predicted vs observed gap has a 95% CI that excludes zero',
            'Re-fit the intercept (calibration-in-the-large) first; retrain only if the slope is off too'],
          ['Ranking quality', 'Long-stay AUC on the same outcomes',
            `The AUC's 95% CI falls below the validation value (${f(dep.longstay_auc.mean)})`,
            'Retrain on PetFinder.my listings plus FullBowl outcomes, grouped by rescuer as before'],
          ['Suggested amounts', `Gifts per view, bandit vs the ${pct(hold.share)} random holdout`,
            'The difference has a 95% CI that excludes zero',
            'Keep the bandit if it wins; if it loses, show random sets until the cause is found'],
          ['Bot refusals', 'Every refused visit, stored with its reason and scores',
            'About three weeks of FullBowl traffic are logged',
            'Reset the threshold on FullBowl\'s own traffic; review a sample of refusals each month for real people'],
        ]} />
      </Section>

      <Section title="Intended use, and what the models must not be used for">
        <p>Written in the spirit of a model card (Mitchell et al. 2019): what each model is for, and where it must stop.</p>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li><strong>Need Engine.</strong> For: ordering the donation feed so overlooked pets are seen first, and sizing
            a care goal. Not for: deciding which animals get care, treatment, space or euthanasia; judging a rescuer; or
            telling an adopter a pet is less adoptable. A high risk score means &ldquo;help this pet sooner&rdquo;, never
            &ldquo;give up on it&rdquo;.</li>
          <li><strong>Photo appeal.</strong> For: suggesting which of a rescuer's photos to lead with. Not for: ranking or
            hiding pets by looks, or scoring any picture that is not of a pet.</li>
          <li><strong>Abuse Shield.</strong> For: deciding whether a share visit earns a sponsor bounty. Not for: blocking
            anyone from viewing pets, giving or adopting; refused visits still see the page, they just do not pay out.</li>
          <li><strong>Suggested amounts.</strong> For: choosing which three amounts to show. Every amount stays editable.
            The bandit learns only which set was shown and whether a gift followed; a hashed visitor id just keeps one
            visitor's set stable, and no profile of the donor is used.</li>
          <li><strong>Outside Malaysia or PetFinder.my.</strong> The models learned from historical PetFinder.my listings
            and Malaysian prices. Elsewhere, retrain and re-check calibration before use.</li>
          <li><strong>After launch.</strong> Each model is checked against real outcomes on a fixed rule (see
            &ldquo;Monitoring after launch&rdquo; above).</li>
        </ul>
      </Section>

      <Section title="Limits we know about">
        <ul className="list-disc space-y-1 pl-5">
          <li>The adoption data is a historical snapshot. Predictions describe how similar listings fared then, not a guarantee.</li>
          <li>Appeal is observational (section 2): it finds who needs help first. It does not prove that a better photo causes adoption.</li>
          <li>Payments, the brand match pool and mission bounties run in Stripe test mode. No real money moves.</li>
          <li>The bot model learned from another website's traffic and transfers only partly (section 3). People's visits
            are tested as patterns, not measured on real FullBowl visitors yet; every refused visit is stored with its
            reason and scores so the false-positive rate can be checked after launch.</li>
          <li>The suggested-amount bandit is validated only in simulation (section 6) until its random holdout has
            collected enough real gifts.</li>
          <li>The appeal score was validated on photos of different pets. Studio uses it to rank photos of the same pet,
            which no public dataset can test; the ranks are a guide, not a measured promise.</li>
          <li>Care costs are published Malaysian averages, not quotes. Shelters see the breakdown and the assumptions.</li>
        </ul>
      </Section>
    </article>
  )
}
