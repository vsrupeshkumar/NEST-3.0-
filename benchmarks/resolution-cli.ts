/**
 * npm run bench:resolution — is the original conflict resolved? ContextCourt's
 * re-hearing vs three approach-class baselines on 11 hard cases. Writes nothing.
 */
import { formatResolutionReport, runResolutionBench } from './resolution-bench';

console.log(formatResolutionReport(await runResolutionBench()));
console.log(
  '\nApproach classes, not vendor products. Synthetic, author-built scenarios on an in-memory site running the production code path.',
);
