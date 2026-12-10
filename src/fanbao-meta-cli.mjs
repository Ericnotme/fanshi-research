// Standalone read-only synthetic meta diagnostic. JSON via stdout only.
import {runNegativeMeta} from './fanbao-meta.mjs';
try {
  if(process.argv.length!==2) throw new Error('No CLI arguments; fixed synthetic protocol only');
  console.log(JSON.stringify(runNegativeMeta(),null,2));
} catch (error) {
  console.error('SYNTHETIC_META_FAILED: '+error.message);
  process.exitCode=1;
}
