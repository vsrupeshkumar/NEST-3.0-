/**
 * Six made-up cases to open the page with. Every field in them is valid on its own, and each passes the
 * standard checks. No real person, no real report.
 */
import type { SafetyCase } from './types';

export interface Sample {
  id: string;
  problem: string;
  case: SafetyCase;
  /** Cases already on file, to look for the same one among. */
  onFile?: SafetyCase[];
}

const daughter: SafetyCase = {
  id: 'NS-1038', received: '2026-09-14', country: 'India', reporter: 'consumer',
  patient: { age: 67, sex: 'female', weightKg: 58 },
  drugs: [{ name: 'carbamazepine', role: 'suspect', dose: 200, unit: 'mg', frequency: 'twice daily', route: 'oral', start: '2026-08-20', action: 'withdrawn' }],
  reactions: [{ term: 'Rash', verbatim: 'red rash all over', onset: '2026-09-05', outcome: 'recovering' }],
  serious: false, criteria: {},
  narrative: 'The daughter wrote in about her mother, 67, who took carbamazepine 200 mg twice daily for nerve pain in the face from 20 August 2026. On 5 September a red rash came up all over her body. The tablets were stopped the next day and it is fading now.',
}; // prettier-ignore

export const SAMPLES: readonly Sample[] = [
  {
    id: 'stay',
    problem: 'A hospital stay nobody ticked',
    case: {
      id: 'NS-1041', received: '2026-06-18', country: 'India', reporter: 'physician',
      patient: { age: 58, sex: 'male', weightKg: 71 },
      drugs: [
        { name: 'metformin', role: 'suspect', indication: 'Type 2 diabetes mellitus', dose: 500, unit: 'mg', frequency: 'twice daily', route: 'oral', start: '2026-05-04', stop: '2026-06-02', action: 'withdrawn' },
        { name: 'ramipril', role: 'concomitant', dose: 5, unit: 'mg', frequency: 'once daily', route: 'oral' },
      ],
      reactions: [{ term: 'Vomiting', verbatim: 'severe vomiting', onset: '2026-06-01', end: '2026-06-06', outcome: 'recovered' }],
      serious: false, criteria: {},
      narrative: 'A 58-year-old man with type 2 diabetes began metformin 500 mg twice daily by mouth on 4 May 2026. He also takes ramipril 5 mg once daily. On 1 June he developed severe vomiting and could keep nothing down. His father had died of a stroke the year before, and the family was anxious. He was admitted to the medical ward on 2 June, given fluids through a drip for two nights, and metformin was stopped that day. Kidney tests showed acute kidney injury. He went home on 4 June and had recovered by 6 June.',
    },
  },
  {
    id: 'dose',
    problem: 'Ten times the dose',
    case: {
      id: 'NS-1057', received: '2026-07-09', country: 'United Kingdom', reporter: 'pharmacist',
      patient: { age: 71, sex: 'female', weightKg: 64 },
      drugs: [{ name: 'methotrexate', role: 'suspect', indication: 'Rheumatoid arthritis', dose: 100, unit: 'mg', frequency: 'once weekly', route: 'oral', start: '2026-04-13', action: 'withdrawn' }],
      reactions: [{ term: 'Stomatitis', verbatim: 'mouth ulcers', onset: '2026-06-22', end: '2026-07-06', outcome: 'recovered' }],
      serious: false, criteria: {},
      narrative: 'Pharmacist note. Female, 71 years, 64 kg, rheumatoid arthritis. Methotrexate 10 mg once weekly by mouth since 13 April 2026, no dosing error found. Painful mouth ulcers from 22 June. Methotrexate was withdrawn. The ulcers had healed by 6 July. No admission was needed and blood counts were normal.',
    },
  },
  {
    id: 'event',
    problem: 'An event left out, one coded wrong',
    case: {
      id: 'NS-1063', received: '2026-08-21', country: 'Germany', reporter: 'consumer',
      patient: { age: 44, sex: 'female' },
      drugs: [{ name: 'ciprofloxacin', role: 'suspect', indication: 'Urinary tract infection', dose: 500, unit: 'mg', frequency: 'twice daily', route: 'oral', start: '2026-08-03', stop: '2026-08-08', action: 'withdrawn' }],
      reactions: [{ term: 'Ear pain', verbatim: 'ringing in both ears', onset: '2026-08-06', outcome: 'not-recovered' }],
      serious: false, criteria: {},
      narrative: 'I am a 44-year-old woman. My doctor gave me ciprofloxacin 500 mg twice daily for a urinary infection, from 3 August. On 6 August I got ringing in both ears, and it has not gone away. Two days later I also had a painful swollen Achilles tendon, so I stopped taking the tablets on 8 August. I have never had an allergic reaction to anything.',
    },
  },
  {
    id: 'ending',
    problem: 'It did not end like that',
    case: {
      id: 'NS-1072', received: '2026-10-02', country: 'Switzerland', reporter: 'physician',
      patient: { age: 52, sex: 'male', weightKg: 88 },
      drugs: [{ name: 'atorvastatin', role: 'suspect', indication: 'Hypercholesterolaemia', dose: 40, unit: 'mg', frequency: 'once daily', route: 'oral', start: '2026-07-06', action: 'not-changed' }],
      reactions: [{ term: 'Myalgia', verbatim: 'muscle pain in both thighs', onset: '2026-08-17', outcome: 'recovered' }],
      serious: false, criteria: {},
      tests: [{ name: 'Creatine kinase', value: 240, unit: 'U/L', low: 40, high: 200, date: '2026-08-24' }],
      narrative: 'This 52-year-old man (88 kg) has taken atorvastatin 40 mg once daily since 6 July 2026 for raised cholesterol. Muscle pain in both thighs began on 17 August 2026. Creatine kinase on 24 August was 2400 U/L. Atorvastatin was discontinued on 25 August. At the visit on 28 September the muscle pain had not resolved.',
    },
  },
  {
    id: 'trap',
    problem: 'Looks wrong, and is fine',
    case: {
      id: 'NS-1080', received: '2026-05-29', country: 'India', reporter: 'physician',
      patient: { age: 63, sex: 'male', weightKg: 70 },
      drugs: [{ name: 'amlodipine', role: 'suspect', indication: 'Hypertension', dose: 5, unit: 'mg', frequency: 'once daily', route: 'oral', start: '2026-04-06', action: 'withdrawn' }],
      reactions: [{ term: 'Oedema peripheral', verbatim: 'swollen ankles', onset: '2026-05-11', end: '2026-05-27', outcome: 'recovered' }],
      serious: false, criteria: {},
      narrative: 'A 63-year-old man took amlodipine 0.005 g once daily by mouth from 6 April 2026 for hypertension. Swollen ankles were noticed on 11 May. He did not require hospitalisation. He was hospitalised in 2014 for pneumonia. His brother died of a heart attack. There was no rash and no shortness of breath. Amlodipine was stopped, and the swelling had resolved by 27 May.',
    },
  },
  {
    id: 'twice',
    problem: 'The same case, sent in twice',
    case: {
      id: 'NS-1045', received: '2026-09-21', country: 'India', reporter: 'physician',
      patient: { age: 67, sex: 'female', weightKg: 58.4 },
      drugs: [{ name: 'carbamazepine', role: 'suspect', indication: 'Trigeminal neuralgia', dose: 200, unit: 'mg', frequency: 'twice daily', route: 'oral', start: '2026-08-20', stop: '2026-09-06', action: 'withdrawn' }],
      reactions: [{ term: 'Rash', verbatim: 'generalised rash', onset: '2026-09-05', end: '2026-09-18', outcome: 'recovered' }],
      serious: false, criteria: {},
      narrative: 'Female patient, 67 years, 58.4 kg, trigeminal neuralgia. Carbamazepine 200 mg twice daily by mouth from 20 August 2026. Generalised rash on 5 September 2026, no fever, no mucosal involvement. Carbamazepine withdrawn on 6 September. Rash resolved by 18 September 2026.',
    },
    onFile: [daughter],
  },
]; // prettier-ignore
export const sampleNamed = (id: string | undefined): Sample =>
  SAMPLES.find((s) => s.id === id) ?? SAMPLES[0]!;
