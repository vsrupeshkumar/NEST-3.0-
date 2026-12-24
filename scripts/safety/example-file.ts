/**
 * Writes the example file the page offers: 40 made-up training cases and one pair of duplicates, as E2B(R2) XML.
 * The answers are left behind. Run it with no argument.
 */
import { writeFileSync } from 'node:fs';
import { sampleNamed } from '../../src/safety/samples';
import { load } from './score';
import { toXml } from './xml';

const pair = sampleNamed('twice');
const cases = [
  ...load(['benchmarks/safety/blind/training-i.json']).map((r) => r.case),
  pair.case,
  ...pair.onFile!,
];
writeFileSync(
  'src/safety/data/example-cases.xml',
  `<?xml version="1.0" encoding="UTF-8"?>\n<!-- Made-up cases. No real person or report. -->\n<ichicsr lang="en">\n${cases.map(toXml).join('\n')}\n</ichicsr>\n`,
);
console.log(`${cases.length} cases`);
