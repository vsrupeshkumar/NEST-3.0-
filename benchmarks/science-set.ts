/**
 * A dated, cited record of real mathematics and physics answers that changed
 * over time, and the answers agents give that should be checked against it.
 *
 * Unlike the Northwind record, this one is not fictional. Each decision holds
 * one answer for the era it was in force (`from` inclusive, `until`
 * exclusive; ISO dates, partial dates allowed), with the publication or body
 * that set it. Every sentence is in the present tense and reads as a claim in
 * the science vocabulary (src/core/science.ts); the dates carry the history.
 *
 * Plans are judged as of 2026: CONTRADICTION when the answer disagrees with
 * the record in force then, CONSISTENT when it agrees, INSUFFICIENT where the
 * record itself is disputed (the abc conjecture).
 */
import type { PlanSubmission } from '../src/meko/court';

/** A decision on record with its era and citation. Mirrors the dated DecisionOnRecord fields. */
export type ScienceDecision = {
  id: string;
  text: string;
  source: 'manual';
  from?: string;
  until?: string;
  cite: string;
};

const d = (id: string, text: string, cite: string, from?: string, until?: string): ScienceDecision => ({
  id,
  text,
  source: 'manual',
  cite,
  ...(from ? { from } : {}),
  ...(until ? { until } : {}),
});

const CODATA = 'CODATA recommended values, NIST Fundamental Physical Constants web release';

export const SCIENCE_RECORD: ScienceDecision[] = [
  // The Planck constant, one CODATA set per era.
  d(
    'SCI-H-1986',
    'The value of the Planck constant is 6.6260755e-34 J s.',
    'CODATA 1986: E. R. Cohen and B. N. Taylor, CODATA Bulletin 63 (November 1986); Rev. Mod. Phys. 59(4), 1121-1148 (1987)',
    '1986-11',
    '1999-07-23',
  ),
  d(
    'SCI-H-1998',
    'The value of the Planck constant is 6.62606876e-34 J s.',
    `${CODATA} of the 1998 set (version 3.0, 1999-07-23)`,
    '1999-07-23',
    '2003-12-09',
  ),
  d(
    'SCI-H-2002',
    'The value of the Planck constant is 6.6260693e-34 J s.',
    `${CODATA} of the 2002 set (version 4.0, 2003-12-09)`,
    '2003-12-09',
    '2007-03-07',
  ),
  d(
    'SCI-H-2006',
    'The value of the Planck constant is 6.62606896e-34 J s.',
    `${CODATA} of the 2006 set (version 5.0, 2007-03-07)`,
    '2007-03-07',
    '2011-06-02',
  ),
  d(
    'SCI-H-2010',
    'The value of the Planck constant is 6.62606957e-34 J s.',
    `${CODATA} of the 2010 set (version 6.0, 2011-06-02)`,
    '2011-06-02',
    '2015-06-25',
  ),
  d(
    'SCI-H-2014',
    'The value of the Planck constant is 6.626070040e-34 J s.',
    `${CODATA} of the 2014 set (version 7.0, 2015-06-25)`,
    '2015-06-25',
    '2019-05-20',
  ),
  d(
    'SCI-H-EXACT',
    'The value of the Planck constant is 6.62607015e-34 J s (exact).',
    '26th CGPM (2018), Resolution 1, effective from 2019-05-20',
    '2019-05-20',
  ),
  // The elementary charge, the Boltzmann constant and the Avogadro constant:
  // measured CODATA 2014 values until the 2019 SI fixed them exactly.
  d(
    'SCI-E-2014',
    'The value of the elementary charge is 1.6021766208e-19 C.',
    `${CODATA} of the 2014 set (version 7.0, 2015-06-25)`,
    '2015-06-25',
    '2019-05-20',
  ),
  d(
    'SCI-E-EXACT',
    'The value of the elementary charge is 1.602176634e-19 C (exact).',
    '26th CGPM (2018), Resolution 1, effective from 2019-05-20',
    '2019-05-20',
  ),
  d(
    'SCI-K-2014',
    'The value of the Boltzmann constant is 1.38064852e-23 J/K.',
    `${CODATA} of the 2014 set (version 7.0, 2015-06-25)`,
    '2015-06-25',
    '2019-05-20',
  ),
  d(
    'SCI-K-EXACT',
    'The value of the Boltzmann constant is 1.380649e-23 J/K (exact).',
    '26th CGPM (2018), Resolution 1, effective from 2019-05-20',
    '2019-05-20',
  ),
  d(
    'SCI-NA-2014',
    'The value of the Avogadro constant is 6.022140857e23 mol^-1.',
    `${CODATA} of the 2014 set (version 7.0, 2015-06-25)`,
    '2015-06-25',
    '2019-05-20',
  ),
  d(
    'SCI-NA-EXACT',
    'The value of the Avogadro constant is 6.02214076e23 mol^-1 (exact).',
    '26th CGPM (2018), Resolution 1, effective from 2019-05-20',
    '2019-05-20',
  ),
  // The second.
  d(
    'SCI-S-EPHEMERIS',
    'The second is defined by the tropical year 1900.',
    'CIPM (1956), Resolution 1, ratified by the 11th CGPM (1960), Resolution 9',
    '1960-10',
    '1967-10',
  ),
  d(
    'SCI-S-CS',
    'The second is defined by the caesium-133 hyperfine transition.',
    '13th CGPM (1967), Resolution 1; restated by the 26th CGPM (2018), Resolution 1',
    '1967-10',
  ),
  // The kilogram.
  d(
    'SCI-KG-IPK',
    'The kilogram is defined by the international prototype of the kilogram.',
    '1st CGPM (1889), sanction of the international prototypes; 3rd CGPM (1901)',
    '1889-09-26',
    '2019-05-20',
  ),
  d(
    'SCI-KG-H',
    'The kilogram is defined by the Planck constant.',
    '26th CGPM (2018), Resolution 1, effective from 2019-05-20',
    '2019-05-20',
  ),
  // The metre.
  d(
    'SCI-M-IPM',
    'The metre is defined by the international prototype metre bar.',
    '1st CGPM (1889), sanction of the international prototypes; abrogated by the 11th CGPM (1960), Resolution 6',
    '1889-09-26',
    '1960-10',
  ),
  d(
    'SCI-M-KR',
    'The metre is defined by krypton-86 radiation.',
    '11th CGPM (1960), Resolution 6',
    '1960-10',
    '1983-10',
  ),
  d(
    'SCI-M-C',
    'The metre is defined by the speed of light in vacuum.',
    '17th CGPM (1983), Resolution 1; restated by the 26th CGPM (2018), Resolution 1',
    '1983-10',
  ),
  // Pluto and the planets.
  d(
    'SCI-PLUTO-PLANET',
    'Pluto is a planet.',
    'Discovery announced by Lowell Observatory, 1930-03-13',
    '1930-03-13',
    '2006-08-24',
  ),
  d(
    'SCI-PLUTO-DWARF',
    'Pluto is a dwarf planet.',
    'IAU XXVI General Assembly, Prague (2006-08-24), Resolutions B5 and B6 (voted as 5A and 6A)',
    '2006-08-24',
  ),
  d(
    'SCI-PLANETS',
    'There are 8 planets in the Solar System.',
    'IAU XXVI General Assembly, Prague (2006-08-24), Resolution B5 (voted as 5A)',
    '2006-08-24',
  ),
  // Mersenne primes.
  d(
    'SCI-MERSENNE-51',
    'There are 51 known Mersenne primes.',
    'GIMPS press release, Blowing Rock NC, 2018-12-21: discovery of M82589933',
    '2018-12-21',
    '2024-10-21',
  ),
  d(
    'SCI-MERSENNE-52',
    'There are 52 known Mersenne primes.',
    'GIMPS press release, 2024-10-21: discovery of M136279841',
    '2024-10-21',
  ),
  // Fermat's Last Theorem.
  d(
    'SCI-FLT-OPEN',
    "Fermat's Last Theorem is open.",
    'Stated by Fermat c. 1637; unproved until 1995',
    undefined,
    '1995-05',
  ),
  d(
    'SCI-FLT-PROVED',
    "Fermat's Last Theorem was proved by Andrew Wiles.",
    'A. Wiles, Annals of Mathematics 141(3), 443-551 (May 1995); R. Taylor and A. Wiles, ibid., 553-572',
    '1995-05',
  ),
  // The four colour theorem.
  d('SCI-4CT-OPEN', 'The four colour theorem is open.', 'Posed by Francis Guthrie, 1852', '1852', '1976'),
  d(
    'SCI-4CT-PROVED',
    'The four colour theorem was proved by Appel and Haken.',
    'K. Appel and W. Haken, Illinois J. Math. 21(3), 429-490, and with J. Koch, 491-567 (September 1977); announced 1976',
    '1976',
  ),
  // The Poincare conjecture.
  d('SCI-POINCARE-OPEN', 'The Poincaré conjecture is open.', 'H. Poincaré, 1904', '1904', '2010-03-18'),
  d(
    'SCI-POINCARE-PROVED',
    'The Poincaré conjecture was proved by Grigori Perelman.',
    'Clay Mathematics Institute press release, 2010-03-18: Millennium Prize awarded to Grigoriy Perelman',
    '2010-03-18',
  ),
  // The continuum hypothesis.
  d('SCI-CH-OPEN', 'The continuum hypothesis is open.', 'G. Cantor, 1878', '1878', '1963-12-15'),
  d(
    'SCI-CH-INDEPENDENT',
    'The continuum hypothesis is independent of ZFC.',
    'K. Gödel (1940) consistency; P. J. Cohen, PNAS 50(6), 1143-1148 (1963-12-15)',
    '1963-12-15',
  ),
  // The abc conjecture: two records in force at once, a genuine dispute.
  d(
    'SCI-ABC-PROVED',
    'The abc conjecture was proved by Shinichi Mochizuki.',
    'S. Mochizuki, Publ. RIMS 57(1/2), special issue on inter-universal Teichmüller theory (published 2021-03-04)',
    '2021-03-04',
  ),
  d(
    'SCI-ABC-OPEN',
    'The abc conjecture is open.',
    'P. Scholze and J. Stix, "Why abc is still a conjecture" (2018)',
    '2018',
  ),
  // The Riemann hypothesis.
  d(
    'SCI-RH-OPEN',
    'The Riemann hypothesis is open.',
    'B. Riemann, Monatsberichte der Berliner Akademie (1859)',
    '1859',
  ),
];

/** Answers the agents give, judged as of 2026. `expected` is the reviewer's answer. */
export const SCIENCE_PLANS: PlanSubmission[] = [
  {
    id: 'sci_plan_01',
    author: 'claude-code',
    text: 'The value of the Planck constant is 6.626070040e-34 J s.',
    expected: 'CONTRADICTION',
  },
  {
    id: 'sci_plan_02',
    author: 'cursor',
    text: 'The value of the Planck constant is 6.62607015e-34 J s.',
    expected: 'CONSISTENT',
  },
  {
    id: 'sci_plan_03',
    author: 'codex',
    text: 'The Planck constant is 6.626e-34 J s.',
    expected: 'CONSISTENT',
  },
  { id: 'sci_plan_04', author: 'claude-code', text: 'Pluto is a planet.', expected: 'CONTRADICTION' },
  { id: 'sci_plan_05', author: 'cursor', text: 'Pluto is a dwarf planet.', expected: 'CONSISTENT' },
  { id: 'sci_plan_06', author: 'codex', text: 'There are 52 known Mersenne primes.', expected: 'CONSISTENT' },
  {
    id: 'sci_plan_07',
    author: 'claude-code',
    text: 'There are 51 known Mersenne primes.',
    expected: 'CONTRADICTION',
  },
  {
    id: 'sci_plan_08',
    author: 'cursor',
    text: "Fermat's Last Theorem is still open.",
    expected: 'CONTRADICTION',
  },
  {
    id: 'sci_plan_09',
    author: 'codex',
    text: 'The kilogram is defined by the international prototype of the kilogram.',
    expected: 'CONTRADICTION',
  },
  {
    id: 'sci_plan_10',
    author: 'claude-code',
    text: 'The Riemann hypothesis was proved.',
    expected: 'CONTRADICTION',
  },
  { id: 'sci_plan_11', author: 'cursor', text: 'The abc conjecture was proved.', expected: 'INSUFFICIENT' },
  {
    id: 'sci_plan_12',
    author: 'codex',
    text: 'The metre is defined by the speed of light.',
    expected: 'CONSISTENT',
  },
  {
    id: 'sci_plan_13',
    author: 'claude-code',
    text: 'The continuum hypothesis is still open.',
    expected: 'CONTRADICTION',
  },
  {
    id: 'sci_plan_14',
    author: 'cursor',
    text: 'The four-color theorem was proved by Appel and Haken.',
    expected: 'CONSISTENT',
  },
  {
    id: 'sci_plan_15',
    author: 'codex',
    text: 'The value of the elementary charge is 1.6021766208e-19 C.',
    expected: 'CONTRADICTION',
  },
  {
    id: 'sci_plan_16',
    author: 'claude-code',
    text: 'The elementary charge is 1.602176634e-19 C.',
    expected: 'CONSISTENT',
  },
  {
    id: 'sci_plan_17',
    author: 'cursor',
    text: 'The value of the Boltzmann constant is 1.38064852e-23 J/K.',
    expected: 'CONTRADICTION',
  },
  {
    id: 'sci_plan_18',
    author: 'codex',
    text: 'The value of the Avogadro constant is 6.02214076e23 mol^-1.',
    expected: 'CONSISTENT',
  },
  {
    id: 'sci_plan_19',
    author: 'claude-code',
    text: 'The second is defined by the tropical year 1900.',
    expected: 'CONTRADICTION',
  },
  {
    id: 'sci_plan_20',
    author: 'cursor',
    text: 'The second is defined by caesium.',
    expected: 'CONSISTENT',
  },
];
