import test from 'node:test';
import assert from 'node:assert/strict';
import {publicRealEvidenceReadiness,auditExperimentMetadata} from '../src/negative-meta-readiness.mjs';

// Explicitly synthetic schema fixtures; no private data, real trading or market returns.
const day=n=>`2035-01-${String(n).padStart(2,'0')}T00:00:00.000Z`;
const stubHash='a'.repeat(64);
function row({name='FIXTURE_A',group='BLOCK_A',fold='TRAIN',cutoff=3,start=4,end=5,matured=6}={}) {
  return {experimentRef:name,dependenceGroup:group,fold,attributionStatus:'DOCUMENTED_REGISTRATION',
    registrationSha256:stubHash,strategySha256:stubHash,protocolSha256:stubHash,inputSha256:stubHash,
    registeredAt:day(1),decisionCutoffAt:day(cutoff),latestFeatureAvailableAt:day(cutoff),
    outcomeWindowStartAt:day(start),outcomeWindowEndAt:day(end),outcomeMaturedAt:day(matured),
    outcomeStatus:'VALID',economicLabel:'NONPOSITIVE',riskLabel:'PASS'};
}
function fixture(){
  return {schemaVersion:1,sourceKind:'synthetic_schema_fixture',auditAsOf:day(20),
    splitFrozenAt:day(1),embargoHours:48,experiments:[row(),row({
      name:'FIXTURE_B',group:'BLOCK_B',fold:'EVALUATION',cutoff:8,start:9,end:10,matured:11})]};
}

test('actual public evidence status is NOT_RUN and no private source is read',()=>{
  const report=publicRealEvidenceReadiness();
  assert.equal(report.status,'NOT_RUN');
  assert.equal(report.eligibleExperimentLabelsInPublicRepository,0);
  assert.equal(report.realMetaTrainingPerformed,false);
  assert.equal(report.prospectiveObservations,0);
  assert.ok(report.reasonCodes.includes('NO_PUBLISHED_ATTRIBUTABLE_FROZEN_EXPERIMENT_LEDGER'));
});
test('synthetic fixture gate validates strict metadata without claiming real training',()=>{
  const a=auditExperimentMetadata(fixture());
  assert.equal(a.status,'SCHEMA_FIXTURE_ONLY');
  assert.equal(a.matureCategoricalOutcomes,2);
  assert.equal(a.realMetaTrainingPerformed,false);
  assert.deepEqual(a,auditExperimentMetadata(fixture()));
  assert.equal(JSON.stringify(a).includes('FIXTURE_A'),false);
});
test('rejects unknown raw trade metadata and does not echo input',()=>{
  const input=fixture();
  input.experiments[0].rawIncome='DO_NOT_ECHO';
  assert.throws(()=>auditExperimentMetadata(input),e=>e.message==='INVALID_EXPERIMENT_SCHEMA'&&!e.message.includes('DO_NOT_ECHO'));
});
test('rejects missing attribution, hash, post-cutoff feature and post-decision registration',()=>{
  for(const [key,value,code] of [
    ['attributionStatus','UNKNOWN','UNATTRIBUTABLE_EXPERIMENT'],
    ['registrationSha256','not-hash','MISSING_FROZEN_RESEARCH_HASH'],
    ['latestFeatureAvailableAt',day(4),'FUTURE_FEATURE'],
    ['registeredAt',day(4),'UNFROZEN_DECISION']]){
    const input=fixture();input.experiments[0][key]=value;
    assert.throws(()=>auditExperimentMetadata(input),new RegExp(code));
  }
});
test('rejects immature outcomes and nonvalid rows with economic labels',()=>{
  let input=fixture();
  input.experiments[1].outcomeMaturedAt=day(9);
  assert.throws(()=>auditExperimentMetadata(input),/IMMATURE_OUTCOME/);
  input=fixture();
  input.experiments[0].outcomeStatus='DEGRADED';
  assert.throws(()=>auditExperimentMetadata(input),/NONVALID_ROW_HAS_ECONOMIC_LABEL/);
});
test('counts data unavailable separately, not as economic failure',()=>{
  const input=fixture();
  input.experiments.push({...row({name:'FIXTURE_C',group:'BLOCK_C'}),outcomeStatus:'DATA_UNAVAILABLE',
    outcomeMaturedAt:null,economicLabel:null,riskLabel:null});
  const result=auditExperimentMetadata(input);
  assert.equal(result.registeredExperiments,3);
  assert.equal(result.foldStatusCounts.TRAIN.DATA_UNAVAILABLE,1);
  assert.equal(result.validEconomicNonpositiveCount,2);
  assert.equal(result.matureCategoricalOutcomes,2);
});
test('rejects overlapping and same-group split contamination',()=>{
  let input=fixture();input.experiments[1].dependenceGroup='BLOCK_A';
  assert.throws(()=>auditExperimentMetadata(input),/DEPENDENCE_GROUP_CROSSES_FOLD/);
  input=fixture();input.experiments[0].outcomeMaturedAt=day(7);
  assert.throws(()=>auditExperimentMetadata(input),/CHRONOLOGICAL_PURGE_EMBARGO_VIOLATION/);
  input=fixture();input.experiments[0].outcomeWindowEndAt=day(9);input.experiments[0].outcomeMaturedAt=day(10);
  assert.throws(()=>auditExperimentMetadata(input),/CHRONOLOGICAL_PURGE_EMBARGO_VIOLATION/);
});
test('strict timestamps reject nonexistent UTC dates and duplicate experiment refs',()=>{
  let input=fixture();input.auditAsOf='2035-02-30T00:00:00.000Z';
  assert.throws(()=>auditExperimentMetadata(input),/INVALID_UTC_TIMESTAMP/);
  input=fixture();input.experiments[1].experimentRef='FIXTURE_A';
  assert.throws(()=>auditExperimentMetadata(input),/DUPLICATE_EXPERIMENT_REFERENCE/);
});
test('no mature valid evaluation label means metadata NOT_READY',()=>{
  const input=fixture();
  Object.assign(input.experiments[1],{outcomeStatus:'NOT_RUN',outcomeMaturedAt:null,economicLabel:null,riskLabel:null});
  const result=auditExperimentMetadata(input);
  assert.equal(result.status,'NOT_READY');
  assert.ok(result.reasons.includes('MATURE_VALID_OUTCOME_REQUIRED_IN_EACH_FOLD'));
  assert.equal(result.matureCategoricalOutcomes,1);
});
