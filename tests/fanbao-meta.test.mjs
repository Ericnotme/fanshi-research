import test from 'node:test';
import assert from 'node:assert/strict';
import { candidates, developmentEvaluation, score, splits, syntheticData } from '../src/core.mjs';
import { PLAN, developmentInput, seedReport, fitMeta, rankMeta, rankBaseline,
  failureDiagnostics, evaluateMeta, runNegativeMeta } from '../src/fanbao-meta.mjs';

test('generate only development prices; inert suffix preserves core geometry',()=>{
  const calls=[];
  const bars=developmentInput(1,(seed,count)=>{calls.push({seed,count});return syntheticData(seed,count)});
  assert.deepEqual(calls,[{seed:1,count:540}]);
  assert.equal(bars.length,720);
  assert.equal(new Set(bars.slice(540).map(b=>b.close)).size,1);
  assert.equal(bars[540].close,bars[539].close);
  assert.deepEqual(bars.map(r=>r.t),Array.from({length:720},(_,i)=>i));
  // Test-only verification of the structural transformation: arbitrary
  // suffix modifications cannot change development metrics.
  const modified=structuredClone(bars);
  for(let i=540;i<720;i++) modified[i].close*=1+10*(i-539);
  const evaluate=b=>developmentEvaluation(b,candidates(),PLAN.costs);
  assert.deepEqual(evaluate(bars),evaluate(modified));
  assert.equal(evaluate(bars).split.test[0],542);
});

test('fixed seed block, training-only fit, exact candidate budget',()=>{
  const rows=PLAN.trainSeeds.map(seed=>seedReport(seed));
  const model=fitMeta(rows);
  assert.deepEqual(model.fittedSeeds,PLAN.trainSeeds);
  assert.equal(model.trainingRows,64*8);
  const evaluation=seedReport(65);
  assert.throws(()=>fitMeta([...rows,evaluation]),/training seeds/);
  assert.throws(()=>fitMeta([...rows.slice(0,-1),evaluation]),/training seeds/);
  assert.throws(()=>fitMeta(rows.slice(0,-1)),/training seeds/);
  assert.throws(()=>fitMeta([...rows.slice(0,-1),rows[0]]),/training seeds/);
  assert.throws(()=>fitMeta([{...rows[0],records:rows[0].records.slice(1)},...rows.slice(1)]),/Incomplete/);
  assert.throws(()=>seedReport(97),/fixed disjoint/);
  assert.throws(()=>seedReport(0),/fixed disjoint/);
});

test('evaluation ranking cannot read validation outcomes or gate flags',()=>{
  const model=fitMeta(PLAN.trainSeeds.map(seed=>seedReport(seed)));
  const report=seedReport(65);
  const meta=rankMeta(report.records,model),base=rankBaseline(report.records);
  const modified=report.records.map((r,i)=>({...r,eligible:!r.eligible,
    reason:'changed',validation:{netReturn:1e8*(i-3),maxDrawdown:i/8}}));
  assert.deepEqual(rankMeta(modified,model),meta);
  assert.deepEqual(rankBaseline(modified),base);
  // Guard even against accidental property inspection in ranking.
  for(const row of modified) Object.defineProperties(row,{
    validation:{get(){throw new Error('LEAKED_EVAL_VALIDATION')}},
    eligible:{get(){throw new Error('LEAKED_ELIGIBILITY')}},
    reason:{get(){throw new Error('LEAKED_REASON')}}
  });
  assert.deepEqual(rankMeta(modified,model),meta);
  assert.deepEqual(rankBaseline(modified),base);
});

test('strict exclusion is not generic false negative; overlapping failures retained',()=>{
  const row=(id,netReturn,maxDrawdown,eligible,reason,grossReturn=netReturn)=>
    ({id,validation:{netReturn,maxDrawdown,grossReturn},eligible,reason});
  const rows=[
    row('a',0.1,.2,true,'eligible'), // passes both; baseline retained
    row('b',.1,.2,false,'outside_train_top3'), // strict excluded pass
    row('c',.1,.21,false,'outside_train_top3'), // positive but excessive DD: no pass
    row('d',0,.1,false,'outside_train_top3',.01), // gross >0, costs eroded to zero: no pass
    row('e',-.1,.3,false,'outside_train_top3') // two overlapping failures
  ];
  const x=failureDiagnostics(rows,['a']);
  assert.equal(x.strictExcludedPass,1);
  assert.equal(x.outsideOriginalTrainTop3,4);
  assert.equal(x.validationGatePass,2);
  assert.equal(x.nonpositiveValidation,2);
  assert.equal(x.costErosionToNonpositiveValidation,1);
  assert.equal(x.exceedsValidationDrawdown,2);
  assert.equal(x.eligibleUnderOriginalGate,1);
});

test('malformed, missing, non-synthetic or conflicting data abort; never labeled loss',()=>{
  assert.throws(()=>seedReport(1,{generator:(seed,count)=>({...syntheticData(seed,count),source:'live'})}),/non-synthetic/);
  assert.throws(()=>seedReport(1,{evaluator:()=>{throw Error('data unavailable')}}),/data unavailable/);
  assert.throws(()=>seedReport(1,{evaluator:()=>null}),/Missing/);
  const mutate=f=>(...a)=>f(developmentEvaluation(...a));
  assert.throws(()=>seedReport(1,{evaluator:mutate(r=>({...r,records:r.records.slice(1)}))}),/Missing/);
  assert.throws(()=>seedReport(1,{evaluator:mutate(r=>({...r,records:[r.records[0],...r.records.slice(0,7)]}))}),/duplicate/);
  assert.throws(()=>seedReport(1,{evaluator:mutate(r=>{r.records[0].validation.netReturn=NaN;return r})}),/Non-finite/);
  assert.throws(()=>seedReport(1,{evaluator:mutate(r=>{r.records[0].eligible=!r.records[0].eligible;return r})}),/gate\/reason conflict/);
  assert.throws(()=>runNegativeMeta({evaluator:()=>{throw Error('failed') }}),/failed/);
});

test('fixed evaluated budgets, train-first order, no test prices/outcomes, deterministic, no promotion',()=>{
  const calls=[];
  const r=runNegativeMeta({generator:(seed,count)=>{calls.push([seed,count]);return syntheticData(seed,count)}});
  assert.deepEqual(calls,[...PLAN.trainSeeds,...PLAN.evaluateSeeds].map(s=>[s,540]));
  assert.deepEqual(r,runNegativeMeta());
  assert.equal(r.train.registered,512);
  assert.equal(r.train.failureDiagnostics.registered,512);
  assert.equal(Object.values(r.train.failureDiagnostics.engineReasonCounts).reduce((a,b)=>a+b,0),512);
  assert.equal(r.evaluation.failureDiagnostics.registered,256);
  assert.equal(r.evaluation.failureDiagnostics.outsideOriginalTrainTop3,160);
  assert.equal(r.evaluation.perSeed.length,32);
  const audit=r.candidateAudit;
  assert.equal(audit.training.length,512);
  assert.equal(audit.evaluation.length,256);
  const idx=name=>audit.columns.indexOf(name);
  assert.ok([...audit.training,...audit.evaluation].every(row=>row.length===audit.columns.length));
  assert.ok(audit.training.every(row=>row[idx('predictedValidationUtility')]===null));
  assert.ok(audit.evaluation.every(row=>Number.isFinite(row[idx('predictedValidationUtility')])));
  assert.equal(audit.evaluation.filter(row=>row[idx('strictExcludedPass')]).length,r.evaluation.failureDiagnostics.strictExcludedPass);
  assert.equal(audit.training.filter(row=>row[idx('strictExcludedPass')]).length,r.train.failureDiagnostics.strictExcludedPass);
  assert.equal(audit.evaluation.filter(row=>row[idx('costErosionToNonpositiveValidation')]).length,r.evaluation.failureDiagnostics.costErosionToNonpositiveValidation);
  for(const key of ['baseline','meta']){
    const e=r.evaluation[key];
    assert.equal(e.registered,96);
    assert.equal(e.valid,96);
    assert.equal(e.coverage,1);
    assert.equal(e.positive/e.registered,e.validPositiveFractionOfRegistered);
    assert.ok(e.positiveAndDrawdownGate<=e.positive);
    assert.equal(e.seedBalancedMeanValidationUtility,
      r.evaluation.perSeed.map(s=>s[key].meanValidationUtility).reduce((a,b)=>a+b,0)/32);
    assert.ok(r.evaluation.perSeed.every(s=>s[key].selectedIds.length===3));
  }
  const d=r.evaluation.failureDiagnostics;
  assert.equal(d.strictExcludedPass+d.eligibleUnderOriginalGate,d.validationGatePass);
  assert.equal(Object.values(d.engineReasonCounts).reduce((a,b)=>a+b,0),d.registered);
  assert.ok(r.evaluation.metaOnlyStrictExcludedPass<=d.strictExcludedPass);
  assert.equal(r.evaluation.utilitySeedWins+r.evaluation.utilitySeedTies+r.evaluation.utilitySeedLosses,32);
  assert.equal(r.evidence.realDataStatus,'NOT_RUN');
  assert.equal(r.evidence.realTransactionRowsRead,0);
  assert.equal(r.evidence.actualHeldOutPricesGenerated,0);
  assert.equal(r.evidence.heldOutOutcomesRead,0);
  assert.equal(r.evidence.promotedCandidates,0);
  assert.equal(r.evidence.prospectiveObservations,0);
  assert.equal(r.evidence.profitValidated,false);
  assert.equal(r.evidence.tradingSignal,false);
});
