/** Hides known slips in copies of the person's own cases, and says how many of them the swarm finds. */
import { useEffect, useState } from 'react';
import { estimate, plantAll, tryPlant, type Plant, type Tried } from '../../safety/selftest';
import { checkOne, keyOf, type Decisions, type Row } from '../../safety/worklist';

const BATCH = 5;
const KIND_WORDS: Record<string, string> = { 'missing-event': 'event left out', lab: 'lab result', timeline: 'date' }; // prettier-ignore
const whole = (x: number): number => Math.round(x);

/** Real errors a file's findings stand for: 1 or 0 where a person decided, the judge's chance where nobody has. */
export function pointedAt(rows: readonly Row[], decided: Decisions, only?: ReadonlySet<string>): number {
  return rows.reduce(
    (sum, r) =>
      sum +
      (r.result?.findings ?? []).reduce((t, f) => {
        const d = decided[r.case.id]?.[keyOf(f)];
        if (only && !only.has(`${r.case.id}|${keyOf(f)}`)) return t;
        return f.kind === 'duplicate' || d === 'not' ? t : t + (d === 'real' ? 1 : f.chance);
      }, 0),
    0,
  );
}

export function SelfTest({ rows, decided }: { rows: Row[]; decided: Decisions }) {
  const [plants, setPlants] = useState<Plant[] | null>(null);
  const [tried, setTried] = useState<Tried[]>([]);
  const [alone, setAlone] = useState<ReadonlySet<string>>();
  const busy = plants !== null && tried.length < plants.length;

  useEffect(() => {
    if (!plants || !busy) return;
    const t = setTimeout(() => {
      const by = new Map(rows.map((r) => [r.case.id, r.case]));
      const next = plants
        .slice(tried.length, tried.length + BATCH)
        .map((p) => tryPlant(p, by.get(p.case.id)!));
      setTried((all) => [...all, ...next]);
    });
    return () => clearTimeout(t);
  }, [busy, plants, rows, tried.length]);

  const start = () => {
    const cases = rows.filter((r) => r.result).map((r) => r.case);
    setTried([]);
    // The slips are put to the agents without the language reader, so their own findings are what can be scaled up.
    setAlone(
      rows.some((r) => r.result?.findings.some((f) => f.read))
        ? new Set(
            cases.flatMap((c) => checkOne(c, []).result?.findings.map((f) => `${c.id}|${keyOf(f)}`) ?? []),
          )
        : undefined,
    );
    setPlants(plantAll(cases));
  };
  if (!plants)
    return (
      <p className="sf-test">
        <button className="button subtle" onClick={start}>
          Test the swarm on this file
        </button>
        <span>It hides known mistakes in copies of these cases and counts how many are found.</span>
      </p>
    );
  if (busy)
    return (
      <p role="status">
        Hidden mistakes tried: {tried.length} of {plants.length}.
      </p>
    );
  const pointed = pointedAt(rows, decided);
  const e = estimate(tried, pointedAt(rows, decided, alone), pointed);
  const missed = tried.filter((t) => !t.found);
  if (!e)
    return <p role="status">This file is too small to test on: it takes at least 20 hidden mistakes.</p>;
  return (
    <details className="sf-more" open>
      <summary>
        {e.found} of {e.planted} hidden mistakes found
      </summary>
      <p role="status">
        The findings on this list stand for about {whole(e.pointed)} real errors. At this rate, about{' '}
        <strong>{whole(e.left)} more</strong> are likely still in the file ({whole(e.between[0])} to{' '}
        {whole(e.between[1])}). Your decisions change this number.
      </p>
      <table className="study-table">
        <thead>
          <tr>
            <th scope="col">Kind of mistake</th>
            <th scope="col">Hidden</th>
            <th scope="col">Found</th>
          </tr>
        </thead>
        <tbody>
          {e.kinds.map((k) => (
            <tr key={k.kind}>
              <th scope="row">{KIND_WORDS[k.kind] ?? k.kind}</th>
              <td>{k.planted}</td>
              <td>{k.found}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {missed.length > 0 && (
        <details>
          <summary>The {missed.length} it missed</summary>
          <ul className="pr-files">
            {missed.map(({ plant: p }) => (
              <li key={`${p.case.id}${p.field}${p.slip}`}>
                {p.case.id}: {p.slip}
              </li>
            ))}
          </ul>
        </details>
      )}
      <p>
        Take it as a rough guide. Hidden mistakes are plainer than real ones, so in files of letters and phone
        notes more were left than it said. The cases themselves were not changed, and the language reader is
        not part of this test.
      </p>
    </details>
  );
}
