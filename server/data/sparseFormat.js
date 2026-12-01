// Converts between sparse storage ({ values: {isoDate: v}, goals: {isoDate:
// v} }, keyed by weekEnding ISO date — what's actually written to disk) and
// the positional-array shape ({ series: [...], goalSeries: [...] }) that
// aggregate.js, the department services, and every chart component already
// expect for a given list of weeks. Confining the sparse/positional
// conversion to this one module means none of that downstream code had to
// change for Phase 5 — it still just sees "an array of numbers for these
// weeks," never knowing whether the underlying week list is 10 or 231 long.
//
// A missing key means "no data that week" — converts to `null`, never `0`.
//
// A result (or its note) entered for a week whose Friday hasn't actually
// happened yet is masked back to null here, regardless of what's stored —
// someone pre-filling next week's number early (e.g. a slow-moving figure
// like SKU Avail %) must never make a dashboard/chart/export reflect it
// before that date really arrives; it should appear the moment the date
// comes, not before. This is the one place sparse storage becomes what
// every chart/service sees, so masking here covers all of them at once.
// Goals are deliberately exempt — pre-filling a goal/target for weeks or a
// whole year ahead is normal and expected (see currentYearRange's comment
// in detailService.js), and a target line for an upcoming week isn't "the
// graph changing" the way an early result would be.
function toPositional(sparseMetric, weekEndings) {
  const today = new Date().toISOString().slice(0, 10);
  const isFuture = (iso) => iso > today;

  const series = weekEndings.map((iso) => (isFuture(iso) ? null : sparseMetric.values?.[iso] ?? null));
  const goalSeries = sparseMetric.goals
    ? weekEndings.map((iso) => (Object.prototype.hasOwnProperty.call(sparseMetric.goals, iso) ? sparseMetric.goals[iso] : null))
    : undefined;
  const goal = goalSeries ? lastNonNull(goalSeries) : null;
  // Free-text commentary, one per metric per week — never charted. Unlike
  // `goal` (which intentionally carries an older week's value forward via
  // lastNonNull, since a goal usually stays put until explicitly changed),
  // a note must NOT carry forward: it's this week's specific commentary, so
  // it only shows when the exact latest week (the last entry in
  // weekEndings, via withLatestWeekSummary's always-latest-anchored window)
  // has one — an old note from weeks ago must disappear the moment a newer
  // week's values are entered without a note of its own, not linger and
  // read as if it were still current.
  const noteSeries = sparseMetric.notes
    ? weekEndings.map((iso) =>
        isFuture(iso) ? null : Object.prototype.hasOwnProperty.call(sparseMetric.notes, iso) ? sparseMetric.notes[iso] : null
      )
    : undefined;
  const note = noteSeries ? (noteSeries[noteSeries.length - 1] ?? null) : null;

  const { values, goals, notes, ...structural } = sparseMetric;
  return { ...structural, series, goalSeries, goal, noteSeries, note };
}

function lastNonNull(arr) {
  for (let i = arr.length - 1; i >= 0; i--) {
    if (arr[i] !== null && arr[i] !== undefined) return arr[i];
  }
  return null;
}

// A multi-series point (stacked/grouped metric) counts as "no data" if every
// sub-series is null/undefined — a positional array always carries an object
// at each index (built from a fixed set of series keys), so a genuinely
// blank week looks like `{requested: null, completed: null}`, not `null`
// itself. Without this check that object would get stored as if it were
// real data, permanently turning "no data reported" into a phantom entry.
function isEmptyPoint(v) {
  if (v === null || v === undefined) return true;
  if (typeof v !== "object") return false;
  return Object.values(v).every((x) => x === null || x === undefined);
}

// The same "missing key, not a null value" rule applies WITHIN a partially-
// reported point too — e.g. a metric whose two series started being tracked
// on different dates can have a real early week like {backorder: 0} with no
// `preorder` key at all yet. A positional array can't represent "this one
// sub-series wasn't reported" any way other than null, so toSparse must
// strip those nulls back out rather than writing them as if they were real
// (round-tripping such a week through export/re-import would otherwise turn
// "not yet tracked" into a phantom explicit null forever).
function stripNullSubKeys(v) {
  if (v === null || v === undefined || typeof v !== "object") return v;
  const cleaned = {};
  for (const [key, value] of Object.entries(v)) {
    if (value !== null && value !== undefined) cleaned[key] = value;
  }
  return cleaned;
}

// The inverse — given a positional metric and the weekEnding each array
// index corresponds to, builds the sparse map (skipping null/missing
// positions, since those aren't "data," they're absence of data).
function toSparse(positionalMetric, weekEndings) {
  const values = {};
  const goals = {};
  const notes = {};

  weekEndings.forEach((iso, i) => {
    const v = positionalMetric.series?.[i];
    if (!isEmptyPoint(v)) values[iso] = stripNullSubKeys(v);
    const g = positionalMetric.goalSeries?.[i];
    if (g !== null && g !== undefined) goals[iso] = g;
    const n = positionalMetric.noteSeries?.[i];
    if (n !== null && n !== undefined && n !== "") notes[iso] = n;
  });

  const { series, goalSeries, goal, noteSeries, note, ...structural } = positionalMetric;
  return {
    ...structural,
    values,
    ...(Object.keys(goals).length ? { goals } : {}),
    ...(Object.keys(notes).length ? { notes } : {}),
  };
}

// Every weekEnding key present across a sparse metric's values/goals — used
// to find "the latest week with any data" for default range resolution and
// for coverage counts.
function sparseMetricWeeks(sparseMetric) {
  const keys = new Set([...Object.keys(sparseMetric.values ?? {}), ...Object.keys(sparseMetric.goals ?? {})]);
  return [...keys];
}

module.exports = { toPositional, toSparse, sparseMetricWeeks };
