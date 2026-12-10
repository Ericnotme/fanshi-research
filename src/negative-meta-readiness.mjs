/**
 * Metadata-only readiness audit. No market/account connections, file imports,
 * transaction ingestion, return prediction, private IDs or trading actions.
 * A schema pass is NOT evidence of provenance, economic validity or authority
 * to train. The current public Fanbao research remains NOT_RUN.
 */
const SCHEMA_VERSION = 1;
const TOP_KEYS = ['schemaVersion','sourceKind','auditAsOf','splitFrozenAt','embargoHours','experiments'];
const RECORD_KEYS = ['experimentRef','dependenceGroup','fold','attributionStatus','registrationSha256','strategySha256',
  'protocolSha256','inputSha256','registeredAt','decisionCutoffAt','latestFeatureAvailableAt',
  'outcomeWindowStartAt','outcomeWindowEndAt','outcomeMaturedAt','outcomeStatus','economicLabel','riskLabel'];
const STATUS = Object.freeze(['VALID','DATA_UNAVAILABLE','DEGRADED','PROCEDURAL_EXCLUDED','INCONCLUSIVE','NOT_RUN']);
const SOURCES = Object.freeze(['frozen_real_experiment_metadata','synthetic_schema_fixture']);
function requireCondition(ok, code) { if (!ok) throw new Error(code); }
function exactKeys(v, keys, code) {
  requireCondition(v !== null && typeof v === 'object' && !Array.isArray(v) &&
    Object.getPrototypeOf(v) === Object.prototype &&
    Object.keys(v).length === keys.length && Object.keys(v).every(k => keys.includes(k)), code);
}
function utc(v) {
  requireCondition(typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v), 'INVALID_UTC_TIMESTAMP');
  const t = Date.parse(v);
  requireCondition(Number.isFinite(t) && new Date(t).toISOString() === v, 'INVALID_UTC_TIMESTAMP');
  return t;
}
function ref(v) {
  return typeof v === 'string' && /^[A-Z][A-Z0-9_-]{0,47}$/.test(v);
}
function sha(v) { return typeof v === 'string' && /^[a-f0-9]{64}$/.test(v); }

export function publicRealEvidenceReadiness() {
  // Fixed public-document audit; not a scan of the owner's local files.
  return {
    schemaVersion: SCHEMA_VERSION,
    sourceKind: 'published_data_card_audit',
    status: 'NOT_RUN',
    realMetaTrainingPerformed: false,
    eligibleExperimentLabelsInPublicRepository: 0,
    prospectiveObservations: 0,
    reasonCodes: [
      'NO_PUBLISHED_ATTRIBUTABLE_FROZEN_EXPERIMENT_LEDGER',
      'PRIVATE_EXECUTION_AND_INCOME_FILES_NOT_RELEASED',
      'STRATEGY_VERSION_AND_DECISION_LOG_UNKNOWN',
      'POSITION_EPISODE_AND_ACCOUNT_EQUITY_HISTORY_INCOMPLETE',
      'MARKET_MECHANISM_LINKAGE_NOT_RUN',
      'NO_FROZEN_CHRONOLOGICALLY_PURGED_REAL_LABEL_COHORT'
    ],
    sources: ['datasets/fanbao-usdm/README.md','datasets/fanbao-usdm/DATA_CARD.md',
      'datasets/fanbao-usdm/VALIDATION.md','docs/research/fanbao-perturbation-preregistration.md'],
    caveat: 'Zero released eligible experiment labels does not prove zero private records. Fills and income rows are never experiment labels.'
  };
}

/**
 * Accepts only frozen research metadata and categorical outcomes. Timestamps
 * are strict UTC ISO strings. No field for PnL, balances, trades or raw IDs.
 * Later real audit requires independent evidence verification outside this
 * module; unverified claims/hashes cannot authenticate attribution.
 * Inputs are deliberately not echoed in output or errors.
 */
export function auditExperimentMetadata(input) {
  exactKeys(input, TOP_KEYS, 'INVALID_METADATA_SCHEMA');
  requireCondition(input.schemaVersion === SCHEMA_VERSION && SOURCES.includes(input.sourceKind), 'INVALID_SOURCE_KIND');
  const audited = utc(input.auditAsOf), splitFrozen = utc(input.splitFrozenAt);
  requireCondition(splitFrozen <= audited, 'SPLIT_FREEZE_AFTER_AUDIT');
  requireCondition(Number.isInteger(input.embargoHours) && input.embargoHours >= 1 &&
    input.embargoHours <= 24 * 366, 'INVALID_EMBARGO');
  requireCondition(Array.isArray(input.experiments) && input.experiments.length > 0 &&
    input.experiments.length <= 50000, 'INVALID_EXPERIMENT_COUNT');
  const refs = new Set(), groupFolds = new Map(), train = [], evaluation = [];
  const counts = {TRAIN:{}, EVALUATION:{}};
  for (const fold of Object.keys(counts)) {
    for (const s of STATUS) counts[fold][s] = 0;
  }
  let validPositive = 0, validNonpositive = 0, validRiskFail = 0, eligibleLabels = 0;
  for (const rec of input.experiments) {
    exactKeys(rec, RECORD_KEYS, 'INVALID_EXPERIMENT_SCHEMA');
    requireCondition(ref(rec.experimentRef) && ref(rec.dependenceGroup), 'INVALID_RESEARCH_REFERENCE');
    requireCondition(!refs.has(rec.experimentRef), 'DUPLICATE_EXPERIMENT_REFERENCE');
    refs.add(rec.experimentRef);
    requireCondition(rec.fold === 'TRAIN' || rec.fold === 'EVALUATION', 'INVALID_FOLD');
    requireCondition(!groupFolds.has(rec.dependenceGroup) || groupFolds.get(rec.dependenceGroup) === rec.fold,
      'DEPENDENCE_GROUP_CROSSES_FOLD');
    groupFolds.set(rec.dependenceGroup, rec.fold);
    requireCondition(rec.attributionStatus === 'DOCUMENTED_REGISTRATION', 'UNATTRIBUTABLE_EXPERIMENT');
    requireCondition([rec.registrationSha256,rec.strategySha256,rec.protocolSha256,rec.inputSha256].every(sha),
      'MISSING_FROZEN_RESEARCH_HASH');
    const registered = utc(rec.registeredAt), cutoff = utc(rec.decisionCutoffAt);
    const feature = utc(rec.latestFeatureAvailableAt), start = utc(rec.outcomeWindowStartAt);
    const end = utc(rec.outcomeWindowEndAt);
    requireCondition(registered <= cutoff && splitFrozen <= cutoff && cutoff <= audited, 'UNFROZEN_DECISION');
    requireCondition(feature <= cutoff, 'FUTURE_FEATURE');
    requireCondition(cutoff <= start && end > start, 'INVALID_OUTCOME_WINDOW');
    requireCondition(STATUS.includes(rec.outcomeStatus),'INVALID_OUTCOME_STATUS');
    let matured = null;
    if (rec.outcomeStatus === 'VALID') {
      matured = utc(rec.outcomeMaturedAt);
      requireCondition(end <= matured && matured <= audited,'IMMATURE_OUTCOME');
      requireCondition(['POSITIVE','NONPOSITIVE'].includes(rec.economicLabel) &&
        ['PASS','FAIL'].includes(rec.riskLabel),'MISSING_CATEGORICAL_OUTCOME');
      eligibleLabels++;
      validPositive += Number(rec.economicLabel === 'POSITIVE');
      validNonpositive += Number(rec.economicLabel === 'NONPOSITIVE');
      validRiskFail += Number(rec.riskLabel === 'FAIL');
    } else {
      requireCondition(rec.outcomeMaturedAt === null && rec.economicLabel === null && rec.riskLabel === null,
        'NONVALID_ROW_HAS_ECONOMIC_LABEL');
    }
    // All scheduled windows in train must be purged, even unavailable rows.
    // Matured train labels must have been known before evaluation decisions.
    const times = {cutoff, start, end, matured, status:rec.outcomeStatus};
    (rec.fold === 'TRAIN' ? train : evaluation).push(times);
    counts[rec.fold][rec.outcomeStatus]++;
  }
  const reasons = [];
  if (!train.length || !evaluation.length) reasons.push('BOTH_FOLDS_REQUIRED');
  if (counts.TRAIN.VALID === 0 || counts.EVALUATION.VALID === 0) reasons.push('MATURE_VALID_OUTCOME_REQUIRED_IN_EACH_FOLD');
  if (train.length && evaluation.length) {
    const latestTrainEnd = train.reduce((acc,r)=>Math.max(acc,r.end,r.matured ?? -Infinity),-Infinity);
    const earliestEvaluationCutoff = evaluation.reduce((acc,r)=>Math.min(acc,r.cutoff),Infinity);
    const earliestEvaluationStart = evaluation.reduce((acc,r)=>Math.min(acc,r.start),Infinity);
    const embargo = input.embargoHours*3600000;
    requireCondition(latestTrainEnd + embargo <= Math.min(earliestEvaluationCutoff,earliestEvaluationStart),
      'CHRONOLOGICAL_PURGE_EMBARGO_VIOLATION');
  }
  const synthetic = input.sourceKind === 'synthetic_schema_fixture';
  return {
    schemaVersion: SCHEMA_VERSION,
    sourceKind: input.sourceKind,
    status: reasons.length ? 'NOT_READY' : synthetic ? 'SCHEMA_FIXTURE_ONLY' : 'METADATA_GATE_PASSED_REVIEW_REQUIRED',
    reasons,
    embargoHours: input.embargoHours,
    registeredExperiments: input.experiments.length,
    foldStatusCounts: counts,
    matureCategoricalOutcomes: eligibleLabels,
    validEconomicPositiveCount: validPositive,
    validEconomicNonpositiveCount: validNonpositive,
    validRiskFailCount: validRiskFail,
    realMetaTrainingPerformed:false,
    prospectiveObservationsClaimed:0,
    interpretation:'Structural checks only. No identity, timestamp, provenance, economic effect or independent-sample verification; no training authorization.'
  };
}
