/**
 * The sandbox seats. One list, read by the engine wiring (labs, operating
 * loop), the "Acting as" picker and the sign-in page, so a seat can never mean
 * one thing on the gate and another in the engine.
 *
 * These are sandbox identities, not accounts: there is no password and nothing
 * leaves the browser. Inside Jira, Atlassian signs the user in and the Forge
 * resolvers take identity from the platform.
 */
export const LABS_PERSONAS = [
  { id: 'sandbox-analyst', label: 'Analyst (designs, sponsors)', short: 'Analyst' },
  { id: 'sandbox-reviewer', label: 'Reviewer (approves, rules)', short: 'Reviewer' },
  { id: 'sandbox-lead', label: 'Lead (records data, administers)', short: 'Lead' },
] as const;

export type PersonaId = (typeof LABS_PERSONAS)[number]['id'];

/** The seat that stands in for a Jira administrator in the operating loop. */
export const ADMIN_PERSONA: PersonaId = 'sandbox-lead';

export function isPersonaId(x: unknown): x is PersonaId {
  return LABS_PERSONAS.some((p) => p.id === x);
}

export function personaOf(id: PersonaId) {
  return LABS_PERSONAS.find((p) => p.id === id)!;
}
