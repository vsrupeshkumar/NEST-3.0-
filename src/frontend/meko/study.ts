/** Who sees which case, in which view and in what order. Fixed beforehand, so nobody picks. No answers are kept here. */
export type View = 'A' | 'B';
/** STOP, CLEAR, same ruling with a new reason, REVIEW, UNCHECKED, and a stop that a change undid. */
export const STUDY_CASES = ['02', '04', '05', '07', '12', '15'] as const;
export const WITHIN = 120;
export const LIMIT = 300;
export const QUESTIONS = [
  'What was the agent going to do, and what happened?',
  'Which decision, or missing decision, explains that result, and what does it say?',
  'What specific change would make the answer different?',
] as const;

/** Reader 1 to 12, then round again. Over twelve readers every case is seen six times in each view, and at every position. */
export function assign(reader: number): Array<{ caseId: string; view: View }> {
  const n = (reader - 1) % 12;
  const size = STUDY_CASES.length;
  return STUDY_CASES.map((_, at) => ({
    caseId: STUDY_CASES[(at + n) % size]!,
    view: at < size / 2 === n < size ? 'A' : 'B',
  }));
}

export interface Answer {
  caseId: string;
  view: View;
  position: number;
  seconds: number;
  timedOut: boolean;
  answers: [string, string, string];
}
export interface Session {
  kind: 'contextcon-reader-session';
  reader: number;
  writesSoftware: 'yes' | 'no' | 'not said';
  items: Answer[];
}
