import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readCases, readXml } from '../../src/safety/e2b';
import { sampleNamed, SAMPLES } from '../../src/safety/samples';
import { runSwarm } from '../../src/safety/swarm';
import type { SafetyCase } from '../../src/safety/types';
import { checkOne, keyOf, ranked, tally, toCsv } from '../../src/safety/worklist';
import { toXml } from '../../scripts/safety/xml';

const TODAY = '2026-12-24';
const wrap = (...x: string[]) =>
  `<?xml version="1.0"?><!DOCTYPE ichicsr SYSTEM "x.dtd"><ichicsr>${x.join('')}</ichicsr>`;

describe('reading a safety database export', () => {
  it('reads E2B(R2) codes into the fields the swarm knows', () => {
    const { cases, problems } = readCases(
      wrap(`<safetyreport><safetyreportid>IN-1</safetyreportid><serious>1</serious><seriousnesshospitalization>1</seriousnesshospitalization>
        <seriousnessdeath>2</seriousnessdeath><receivedateformat>102</receivedateformat><receivedate>20260610</receivedate>
        <primarysource><qualification>3</qualification></primarysource>
        <patient><patientonsetage>7</patientonsetage><patientonsetageunit>802</patientonsetageunit><patientsex>2</patientsex><patientweight>7,5</patientweight>
        <reaction><reactionmeddrapt>Rash</reactionmeddrapt><reactionstartdate>20260602</reactionstartdate><reactionoutcome>1</reactionoutcome></reaction>
        <drug><drugcharacterization>1</drugcharacterization><medicinalproduct>AMOXICILLIN</medicinalproduct><drugstructuredosagenumb>125</drugstructuredosagenumb>
        <drugstructuredosageunit>003</drugstructuredosageunit><drugseparatedosagenumb>1</drugseparatedosagenumb><drugintervaldosageunitnumb>8</drugintervaldosageunitnumb>
        <drugintervaldosagedefinition>805</drugintervaldosagedefinition><drugadministrationroute>048</drugadministrationroute><drugstartdate>202606</drugstartdate><actiondrug>1</actiondrug></drug>
        <summary><narrativeincludeclinical>Rash &amp; fever &#8211; <![CDATA[<38 C>]]></narrativeincludeclinical></summary></patient></safetyreport>`),
      TODAY,
    );
    expect(problems).toEqual([]);
    expect(cases).toEqual([
      {
        id: 'IN-1', received: '2026-06-10', reporter: 'other-health-professional', serious: true, criteria: { hospitalisation: true },
        patient: { age: 7, ageUnit: 'month', sex: 'female', weightKg: 7.5 },
        // "June 2026" is not a day, so no first day is made up.
        drugs: [{ name: 'AMOXICILLIN', role: 'suspect', dose: 125, unit: 'mg', frequency: 'every 8 hours', route: 'oral', action: 'withdrawn' }],
        reactions: [{ term: 'Rash', onset: '2026-06-02', outcome: 'recovered' }],
        tests: [], narrative: 'Rash & fever – <38 C>',
      },
    ]); // prettier-ignore
  });
  it('gives every case the same ruling after a trip through XML', () => {
    const all = SAMPLES.map((s) => s.case);
    const back = readCases(wrap(...all.map(toXml)), TODAY).cases;
    expect(back.map((c) => runSwarm(c).verdict)).toEqual(all.map((c) => runSwarm(c).verdict));
  });
  it('says what it cannot read, and reads the rest', () => {
    const good = sampleNamed('stay').case;
    const r = readCases(JSON.stringify([good, good, { id: 'X-1', drugs: [] }, null]), TODAY);
    expect(r.cases.map((c) => c.id)).toEqual([good.id]);
    expect(r.problems).toHaveLength(3);
    expect(readCases('hello', TODAY).problems[0]).toContain('neither');
    expect(readCases('<ichicsr><safetyreport>', TODAY).problems[0]).toContain('cannot read');
    expect(readCases('<MCCI_IN200100UV01 xmlns="urn:hl7-org:v3"/>', TODAY).problems[0]).toContain('E2B(R3)');
    expect(readCases('<ichicsr/>', TODAY).problems[0]).toContain('no case');
  });
  it('never expands an entity the file declares', () => {
    const x = readXml('<!DOCTYPE a [<!ENTITY b SYSTEM "file:///etc/passwd">]><a>&b;&lt;</a>');
    expect(x.kids[0]!.text).toBe('&b;<');
  });
  it('reads the example file whole', () => {
    const r = readCases(readFileSync('src/safety/data/example-cases.xml', 'utf8'), TODAY);
    expect([r.cases.length, r.problems.length]).toEqual([42, 0]);
  });
});

describe('the worklist', () => {
  const file = [...SAMPLES.map((s) => s.case), ...sampleNamed('twice').onFile!];
  const rows = ranked(file.map((c) => checkOne(c, file)));
  it('puts what must stop first and what is clear last', () => {
    const place = rows.map((r) => ['STOP', 'REVIEW', 'UNCHECKED', 'CLEAR'].indexOf(r.result!.verdict));
    expect(place).toEqual([...place].sort((a, b) => a - b));
    expect(Object.values(tally(rows)).reduce((a, b) => a + b)).toBe(file.length);
  });
  it('counts 15 days for a case that is, or may be, serious', () => {
    const c = sampleNamed('stay').case;
    expect(c.serious).toBe(false);
    expect(checkOne({ ...c, received: '2026-09-20' }, []).due).toBe('2026-10-05');
    expect(checkOne(sampleNamed('trap').case, []).due).toBeNull();
  });
  it('keeps a case it cannot read on the list, and never as a clear one', () => {
    const broken = { ...sampleNamed('stay').case, narrative: null } as unknown as SafetyCase;
    const r = checkOne(broken, []);
    expect(r.result).toBeNull();
    expect(tally([r])).toMatchObject({ CLEAR: 0, UNCHECKED: 1 });
    expect(toCsv([r], {})).toContain('UNREADABLE');
  });
  it('writes out what was decided, and defuses a formula', () => {
    const r = rows.find((x) => x.result!.findings.length)!;
    const f = r.result!.findings[0]!;
    const csv = toCsv([{ ...r, case: { ...r.case, id: '=1+1' } }], { '=1+1': { [keyOf(f)]: 'not' } });
    expect(csv).toContain(`"'=1+1"`);
    expect(csv).toContain('"Not an error"');
  });
});
