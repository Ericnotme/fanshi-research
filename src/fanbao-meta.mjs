/**
 * Research allocation diagnostic for the existing SYNTHETIC evaluator only.
 * No real-market import, held-out outcome, transaction, network, strategy
 * promotion, or modification of the core evaluator. Negative results here
 * are development outcomes, not short/trading signals.
 */
import { candidates, candidateId, developmentEvaluation, invariant, score,
  splits, syntheticData } from './core.mjs';

export const PLAN = Object.freeze({
  schemaVersion: 1,
  id: 'fanbao-negative-meta-v0.1',
  generator: 'lcg-regimes-v1',
  dataBars: 720,
  trainSeeds: Object.freeze(Array.from({length:64}, (_, i) => i + 1)),
  evaluateSeeds: Object.freeze(Array.from({length:32}, (_, i) => i + 65)),
  costs: Object.freeze({feeBps:5, slippageBps:3}),
  candidateBudget: 8,
  selectionBudget: 3,
  ridgeAlpha: 1,
  target: 'validation_net_minus_half_drawdown',
  featureNames: Object.freeze([
    'train_score','train_net','train_gross','train_drawdown','train_cost_drag',
    'train_turnover','train_exposure','candidate_momentum','candidate_log2_lookback'
  ])
});
const expectedIds = candidates().map(candidateId).sort();
const interval = splits(PLAN.dataBars);
const isFiniteNumber = v => typeof v === 'number' && Number.isFinite(v);
const ordered = a => [...a].sort();
const equalArray = (a, b) => a.length === b.length && a.every((v,i)=>v===b[i]);
const mean = a => a.reduce((s,v)=>s+v,0) / a.length;
const dot = (a,b) => a.reduce((s,v,i)=>s+v*b[i],0);
const expectFinite = (x, message) => invariant(isFiniteNumber(x), message);

/**
 * Generate only through the final development bar (540). Pad structural
 * length to 720 with an inert constant-close suffix so the unmodified
 * evaluator keeps its frozen splits. Real generator values for indices
 * 540--719 are neither generated nor passed to it. Validation ends at 540
 * (exclusive), and core has one-bar execution delay. Suffix is never scored.
 */
export function developmentInput(seed, generator=syntheticData) {
  invariant(PLAN.trainSeeds.includes(seed) || PLAN.evaluateSeeds.includes(seed),
    'Seed not in fixed disjoint blocks');
  const boundary = interval.validation[1];
  const data = generator(seed,boundary);
  invariant(data?.source === 'synthetic' && data.generator === PLAN.generator &&
    data.seed === seed && data.bars?.length === boundary,
    'Unexpected or non-synthetic generator data');
  const close = data.bars.at(-1).close;
  const suffix = Array.from({length:PLAN.dataBars-boundary},(_,i)=>({t:boundary+i,close}));
  return [...data.bars,...suffix];
}
function checkMetrics(m, expectedBars) {
  invariant(m && typeof m==='object', 'Missing development metrics');
  for (const field of ['netReturn','grossReturn','maxDrawdown','costPaid',
    'costDrag','turnoverLegs','exposure','bars']) expectFinite(m[field], 'Non-finite metric: '+field);
  invariant(m.bars===expectedBars && m.netReturn>=-1 && m.grossReturn>=-1 &&
    m.maxDrawdown>=0 && m.maxDrawdown<=1 && m.costPaid>=0 &&
    m.costDrag>=-1e-10 && Number.isInteger(m.turnoverLegs) && m.turnoverLegs>=0 &&
    m.exposure>=0 && m.exposure<=1, 'Invalid development metric range');
}
export function rankBaseline(records) {
  return [...records].sort((a,b)=>score(b.train)-score(a.train)||a.id.localeCompare(b.id))
    .slice(0,PLAN.selectionBudget).map(r=>r.id);
}
function validationEconomicGate(row) {
  return row.validation.netReturn>0 && row.validation.maxDrawdown<=.20;
}
function validateReport(r) {
  invariant(r && Array.isArray(r.records) && r.records.length===PLAN.candidateBudget &&
    equalArray(ordered(r.records.map(x=>x.id)),expectedIds),
    'Missing, duplicate or unexpected development candidate');
  invariant(r.split && equalArray(r.split.train,interval.train) &&
    equalArray(r.split.validation,interval.validation) && equalArray(r.split.test,interval.test),
    'Unexpected core evaluation split');
  const originalTop = new Set(rankBaseline(r.records));
  for(const row of r.records) {
    invariant(candidateId(row.candidate)===row.id && row.candidate.threshold===0,'Unexpected candidate definition');
    checkMetrics(row.train, interval.train[1]-interval.train[0]);
    checkMetrics(row.validation, interval.validation[1]-interval.validation[0]);
    const expectedReason=!originalTop.has(row.id)?'outside_train_top3':
      row.validation.netReturn<=0?'nonpositive_validation':
      row.validation.maxDrawdown>.20?'validation_drawdown_limit':'eligible';
    invariant(row.eligible===(expectedReason==='eligible') && row.reason===expectedReason,
      'Evaluator gate/reason conflict');
  }
  return r;
}
export function seedReport(seed,{generator=syntheticData,evaluator=developmentEvaluation}={}) {
  // Explicit allowlisted invocation: no runResearch(), test score or benchmark.
  const report = evaluator(developmentInput(seed,generator),candidates(),{...PLAN.costs});
  validateReport(report);
  return {seed,records:report.records};
}

/** All predictive inputs precede validation. Labels and engine eligibility are excluded. */
export function features(row) {
  const t=row.train;
  const x=[score(t),t.netReturn,t.grossReturn,t.maxDrawdown,t.costDrag,t.turnoverLegs,
    t.exposure,Number(row.candidate.kind==='momentum'),Math.log2(row.candidate.lookback)];
  invariant(x.every(isFiniteNumber),'Non-finite predictor');
  return x;
}
function solveLinear(a, b) {
  // Small deterministic partial-pivot Gaussian elimination, alpha >0.
  const n=b.length,m=a.map((row,i)=>[...row,b[i]]);
  for(let k=0;k<n;k++) {
    let p=k;
    for(let i=k+1;i<n;i++) if(Math.abs(m[i][k])>Math.abs(m[p][k])) p=i;
    invariant(Math.abs(m[p][k])>1e-12,'Singular ridge system');
    [m[p],m[k]]=[m[k],m[p]];
    for(let i=k+1;i<n;i++){
      const q=m[i][k]/m[k][k];
      for(let j=k;j<=n;j++) m[i][j]-=q*m[k][j];
    }
  }
  const x=Array(n).fill(0);
  for(let i=n-1;i>=0;i--) {
    let v=m[i][n];
    for(let j=i+1;j<n;j++) v-=m[i][j]*x[j];
    x[i]=v/m[i][i];
  }
  invariant(x.every(isFiniteNumber),'Invalid fitted coefficients');
  return x;
}

/** Fit only the exact frozen training block; equal rows per seed guarantee
 * equal seed weights. No eligible/reason labels, no validation-derived features.
 */
export function fitMeta(train) {
  invariant(Array.isArray(train) && equalArray(train.map(r=>r.seed).sort((a,b)=>a-b),PLAN.trainSeeds),
    'Meta fit requires exactly the fixed training seeds; evaluation seeds forbidden');
  const rows=train.flatMap(s=>{
    invariant(s.records.length===PLAN.candidateBudget &&
      equalArray(ordered(s.records.map(r=>r.id)),expectedIds),'Incomplete training seed');
    return s.records;
  });
  const x=rows.map(features),y=rows.map(r=>score(r.validation)),p=PLAN.featureNames.length;
  invariant(y.every(isFiniteNumber),'Non-finite training target');
  const center=Array.from({length:p},(_,j)=>mean(x.map(v=>v[j])));
  const scale=Array.from({length:p},(_,j)=>{
    const std=Math.sqrt(mean(x.map(v=>(v[j]-center[j])**2)));
    return std>1e-12?std:1;
  });
  const intercept=mean(y);
  const z=x.map(v=>v.map((q,j)=>(q-center[j])/scale[j]));
  const a=Array.from({length:p},(_,i)=>Array.from({length:p},(_,j)=>
    mean(z.map(v=>v[i]*v[j]))+(i===j?PLAN.ridgeAlpha:0)));
  const b=Array.from({length:p},(_,j)=>mean(z.map((v,i)=>v[j]*(y[i]-intercept))));
  return {alpha:PLAN.ridgeAlpha,featureNames:[...PLAN.featureNames],
    fittedSeeds:[...PLAN.trainSeeds],trainingRows:rows.length,center,scale,intercept,coefficients:solveLinear(a,b)};
}
export function predict(model, row) {
  return model.intercept+dot(features(row).map((x,i)=>(x-model.center[i])/model.scale[i]),model.coefficients);
}
export function rankMeta(records,model) {
  // Rank first using training features only; then inspect validation labels.
  return [...records].sort((a,b)=>predict(model,b)-predict(model,a)||a.id.localeCompare(b.id))
    .slice(0,PLAN.selectionBudget).map(r=>r.id);
}
function summarizeChosen(records,selected) {
  const chosen=selected.map(id=>records.find(r=>r.id===id));
  invariant(chosen.length===PLAN.selectionBudget && new Set(selected).size===selected.length &&
    chosen.every(Boolean),'Selection budget/coverage error');
  return {
    selectedIds:[...selected],
    registered:PLAN.selectionBudget,
    valid:chosen.length,
    positive:chosen.filter(r=>r.validation.netReturn>0).length,
    positiveAndDrawdownGate:chosen.filter(validationEconomicGate).length,
    meanValidationUtility:mean(chosen.map(r=>score(r.validation))),
    meanValidationNet:mean(chosen.map(r=>r.validation.netReturn)),
    meanValidationDrawdown:mean(chosen.map(r=>r.validation.maxDrawdown))
  };
}
/** Overlapping diagnostic labels; strictExcludedPass means ONLY excluded by
 * original training shortlist while BOTH positive validation + DD limit pass.
 * It is not an inferential false negative or promotion.
 */
export function failureDiagnostics(records, baselineIds=rankBaseline(records)) {
  const baseline=new Set(baselineIds);
  return {
    registered:records.length,
    outsideOriginalTrainTop3:records.filter(r=>!baseline.has(r.id)).length,
    nonpositiveValidation:records.filter(r=>r.validation.netReturn<=0).length,
    costErosionToNonpositiveValidation:records.filter(r=>r.validation.grossReturn>0&&r.validation.netReturn<=0).length,
    exceedsValidationDrawdown:records.filter(r=>r.validation.maxDrawdown>.20).length,
    validationGatePass:records.filter(validationEconomicGate).length,
    strictExcludedPass:records.filter(r=>!baseline.has(r.id)&&validationEconomicGate(r)).length,
    eligibleUnderOriginalGate:records.filter(r=>r.eligible===true).length,
    engineReasonCounts:Object.fromEntries(['outside_train_top3','nonpositive_validation','validation_drawdown_limit','eligible']
      .map(reason=>[reason,records.filter(r=>r.reason===reason).length]))
  };
}
// Compact, complete audit of every registered synthetic candidate without
// prices, fills, identifiers from real accounts, or held-out outcomes.
export const AUDIT_COLUMNS=Object.freeze([
  'seed','id','trainUtility','predictedValidationUtility','validationUtility',
  'validationNetReturn','validationGrossReturn','validationMaxDrawdown',
  'engineEligible','engineReason','validationEconomicGate','strictExcludedPass',
  'costErosionToNonpositiveValidation'
]);
function candidateLedger(seedRecords, model=null) {
  return seedRecords.flatMap(({seed,records})=>{
    const baseline=new Set(rankBaseline(records));
    return records.map(row=>[
      seed,row.id,score(row.train),model?predict(model,row):null,score(row.validation),
      row.validation.netReturn,row.validation.grossReturn,row.validation.maxDrawdown,
      row.eligible,row.reason,validationEconomicGate(row),!baseline.has(row.id)&&validationEconomicGate(row),
      row.validation.grossReturn>0&&row.validation.netReturn<=0
    ]);
  });
}
function aggregate(summaries) {
  const sum=k=>summaries.reduce((n,s)=>n+s[k],0);
  const registered=sum('registered'),valid=sum('valid'),positive=sum('positive'),positiveAndDrawdownGate=sum('positiveAndDrawdownGate');
  const perSeedMean=k=>mean(summaries.map(s=>s[k]));
  return {seeds:summaries.length,registered,valid,coverage:valid/registered,positive,
    validPositiveFractionOfRegistered:positive/registered,positiveAndDrawdownGate,
    economicGateFractionOfRegistered:positiveAndDrawdownGate/registered,
    seedBalancedMeanValidationUtility:perSeedMean('meanValidationUtility'),
    seedBalancedMeanValidationNet:perSeedMean('meanValidationNet'),
    seedBalancedMeanValidationDrawdown:perSeedMean('meanValidationDrawdown')};
}
function combineDiagnostics(list) {
  const values=Object.fromEntries(Object.keys(list[0]).filter(k=>k!=='engineReasonCounts')
    .map(k=>[k,list.reduce((n,r)=>n+r[k],0)]));
  values.engineReasonCounts=Object.fromEntries(Object.keys(list[0].engineReasonCounts)
    .map(k=>[k,list.reduce((n,r)=>n+r.engineReasonCounts[k],0)]));
  return values;
}

export function evaluateMeta(evaluation, model) {
  invariant(equalArray(evaluation.map(r=>r.seed).sort((a,b)=>a-b),PLAN.evaluateSeeds),'Invalid evaluation block');
  invariant(equalArray(model.fittedSeeds,PLAN.trainSeeds),'Wrong model provenance');
  const seeds=evaluation.map(({seed,records})=>{
    const baselineIds=rankBaseline(records),metaIds=rankMeta(records,model);
    // Both rankings above have been fixed without reference to validation.
    const overlap=metaIds.filter(id=>baselineIds.includes(id)).length;
    return {seed,baseline:summarizeChosen(records,baselineIds),meta:summarizeChosen(records,metaIds),
      selectedOverlap:overlap,
      metaOnlyStrictExcludedPass:metaIds.filter(id=>!baselineIds.includes(id)&&
        validationEconomicGate(records.find(r=>r.id===id))).length,
      allCandidates:failureDiagnostics(records,baselineIds)};
  });
  const baseline=aggregate(seeds.map(s=>s.baseline)),meta=aggregate(seeds.map(s=>s.meta));
  const diffs=seeds.map(s=>s.meta.meanValidationUtility-s.baseline.meanValidationUtility);
  const overlap=seeds.reduce((n,s)=>n+s.selectedOverlap,0);
  return {baseline,meta,selectedOverlapCount:overlap,selectedOverlapFraction:overlap / baseline.registered,
    metaOnlyStrictExcludedPass:seeds.reduce((n,s)=>n+s.metaOnlyStrictExcludedPass,0),
    seedBalancedDeltaValidationUtility:mean(diffs),
    utilitySeedWins:diffs.filter(x=>x>1e-12).length,
    utilitySeedTies:diffs.filter(x=>Math.abs(x)<=1e-12).length,
    utilitySeedLosses:diffs.filter(x=>x< -1e-12).length,
    failureDiagnostics:combineDiagnostics(seeds.map(s=>s.allCandidates)),perSeed:seeds};
}

/**
 * Fixed causal execution order: generate training development records,
 * freeze coefficients, then generate evaluation development records.
 * Errors abort; missing / malformed data never become performance labels.
 */
export function runNegativeMeta(options={}) {
  const train=PLAN.trainSeeds.map(seed=>seedReport(seed,options));
  const model=fitMeta(train);
  const evaluation=PLAN.evaluateSeeds.map(seed=>seedReport(seed,options));
  return {
    plan:PLAN,
    evidence:{
      kind:'synthetic_development_diagnostic',
      syntheticOnly:true,
      realDataStatus:'NOT_RUN',
      realTransactionRowsRead:0,
      realMarketRowsRead:0,
      prospectiveStatus:'prospective-pending',
      prospectiveObservations:0,
      historicalOutOfSample:'not_claimed',
      actualHeldOutPricesGenerated:0,
      heldOutOutcomesRead:0,
      promotedCandidates:0,
      profitValidated:false,
      tradingSignal:false
    },
    limitations:[
      'Train and evaluation use disjoint fixed seeds but share a single artificial generator and fixed regimes, not independent market validation.',
      'All development utility is synthetic; it estimates research prioritization proxy only, not risk-adjusted strategy performance or actual PnL.',
      'The original core selection gate is unchanged. Strict excluded pass is a retrospective economic-gate diagnostic, not statistical false-negative proof or a promotion.',
      'Only the first 540 synthetic development bars are generated; 180 constant-close inert suffix bars preserve the original 720-bar evaluator split. Actual final-segment synthetic prices and outcomes are ungenerated.',
      'No tuning across seeds, no feature search, no inference/p-values. Invalid records abort rather than become negative labels.',
      'Actual Fanbao personal executions lack verified strategy/decision/position attribution and are unpublished local data. No historical real negative-result meta-learning claim.'
    ],
    train:{seedCount:train.length,registered:train.length*PLAN.candidateBudget,
      failureDiagnostics:combineDiagnostics(train.map(s=>failureDiagnostics(s.records)))},
    model,
    candidateAudit:{
      columns:AUDIT_COLUMNS,
      note:'Rows use the indexed columns above. Training predictions are null rather than reporting in-sample fitted scores. All 768 generated synthetic development candidates retained.',
      training:candidateLedger(train),
      evaluation:candidateLedger(evaluation,model)
    },
    evaluation:evaluateMeta(evaluation,model)
  };
}
