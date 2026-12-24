/**
 * One individual case safety report, as a drug safety team holds it: coded fields beside a free-text
 * narrative. The names follow the parts of ICH E2B(R3) they stand for, kept to the ones the swarm reads.
 */
export type Sex = 'male' | 'female';
export type Outcome =
  'recovered' | 'recovering' | 'not-recovered' | 'recovered-with-sequelae' | 'fatal' | 'unknown';
export type Action =
  'withdrawn' | 'dose-reduced' | 'dose-increased' | 'not-changed' | 'not-applicable' | 'unknown';
export type Role = 'suspect' | 'concomitant' | 'interacting';

export interface Drug {
  name: string;
  role: Role;
  indication?: string;
  /** One single dose. */
  dose?: number;
  unit?: string;
  /** In words, as entered: "twice daily". */
  frequency?: string;
  route?: string;
  /** ISO dates. */
  start?: string;
  stop?: string;
  action?: Action;
}

export interface Reaction {
  /** The coded term (MedDRA preferred term wording). */
  term: string;
  /** What the reporter wrote, when it was kept. */
  verbatim?: string;
  onset?: string;
  end?: string;
  outcome?: Outcome;
}

export interface LabTest {
  name: string;
  value: number;
  unit: string;
  low?: number;
  high?: number;
  date?: string;
}

/** The six reasons a case is serious (ICH E2A). */
export const CRITERIA = [
  'death',
  'lifeThreatening',
  'hospitalisation',
  'disability',
  'congenital',
  'otherImportant',
] as const;
export type Criterion = (typeof CRITERIA)[number];

export interface SafetyCase {
  id: string;
  /** The day the report was first received. */
  received: string;
  country?: string;
  reporter?: 'physician' | 'pharmacist' | 'other-health-professional' | 'consumer' | 'lawyer';
  patient: { age?: number; ageUnit?: 'year' | 'month' | 'week' | 'day'; sex?: Sex; weightKg?: number };
  drugs: Drug[];
  reactions: Reaction[];
  serious: boolean;
  criteria: Partial<Record<Criterion, boolean>>;
  tests?: LabTest[];
  narrative: string;
}

/** What can be wrong while every single field is valid on its own. */
export const KINDS = [
  'seriousness',
  'missing-event',
  'coding',
  'outcome',
  'timeline',
  'dose',
  'drug',
  'action',
  'patient',
  'lab',
  'duplicate',
] as const;
export type Kind = (typeof KINDS)[number];
