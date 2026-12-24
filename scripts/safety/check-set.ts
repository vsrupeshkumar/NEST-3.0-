/** Is a set of labelled cases well formed, and does every case in it pass the standard checks? */
import { readFileSync } from 'node:fs';
import { standardChecks } from '../../src/safety/standard';
import { KINDS, type Kind, type SafetyCase } from '../../src/safety/types';

interface Labelled {
  case: SafetyCase;
  issues: Array<{ kind: Kind; field: string; quote: string }>;
  trap?: string;
}
let bad = 0;
const say = (id: string, what: string): void => {
  bad++;
  console.log(`${id}: ${what}`);
};
const ids = new Set<string>();
for (const path of process.argv.slice(2)) {
  const rows = JSON.parse(readFileSync(path, 'utf8')) as Labelled[];
  for (const { case: c, issues, trap } of rows) {
    if (ids.has(c.id)) say(c.id, 'this id is used twice');
    ids.add(c.id);
    for (const e of standardChecks(c)) say(c.id, `standard check fails on ${e.field}: ${e.message}`);
    for (const i of issues) {
      if (!KINDS.includes(i.kind)) say(c.id, `unknown kind ${i.kind}`);
      if (!c.narrative.includes(i.quote))
        say(c.id, `quote is not word for word in the narrative: ${i.quote}`);
    }
    if (trap !== undefined && issues.length) say(c.id, 'a trap is a clean case, so it has no issues');
  }
  const wrong = rows.filter((r) => r.issues.length).length;
  console.log(`${path}: ${rows.length} cases, ${wrong} with an issue, ${rows.length - wrong} clean`);
}
process.exit(bad ? 1 : 0);
