/**
 * Authorization for the operating loop: agent identities, policy-as-code,
 * capabilities (progressive rollout) and the kill switch.
 *
 * Two gates, in order:
 *  1. Exposure: an agent role can only ever see the skills its identity
 *     lists, and only if the skill's capability is enabled for the requester.
 *  2. Decision: every call is evaluated against declarative policy rules,
 *     including constraints on the call's input. Default is deny.
 *
 * Agents never hold credentials. Skills run with the platform identity of the
 * person who started the run (Forge `asUser`), and only after both gates.
 */
import { fnv } from './store';

export type AgentRole =
  'research' | 'planning' | 'execution' | 'verification' | 'data' | 'policy' | 'monitoring' | 'optimization';

export interface AgentIdentity {
  id: `agent:${AgentRole}`;
  role: AgentRole;
  purpose: string;
  /** Exposure gate: the only skills this agent can be planned onto. */
  skills: string[];
  /** Agents never write except the execution agent, and only through approval. */
  mayWrite: boolean;
}

export const AGENTS: Record<AgentRole, AgentIdentity> = {
  research: {
    id: 'agent:research',
    role: 'research',
    purpose: 'Reads sources and runs the contradiction engine.',
    skills: ['research.analyze_issue'],
    mayWrite: false,
  },
  planning: {
    id: 'agent:planning',
    role: 'planning',
    purpose: 'Turns an intent into a plan of skills. Never executes.',
    skills: [],
    mayWrite: false,
  },
  execution: {
    id: 'agent:execution',
    role: 'execution',
    purpose: 'Drafts changes for a person to approve. Cannot approve or execute in Jira.',
    skills: ['exec.draft_remediation'],
    mayWrite: true,
  },
  verification: {
    id: 'agent:verification',
    role: 'verification',
    purpose: 'Independently re-checks outcomes: certificates, audit chain, drafts.',
    skills: ['verify.certificates', 'verify.audit_chain', 'verify.draft_exists'],
    mayWrite: false,
  },
  data: {
    id: 'agent:data',
    role: 'data',
    purpose: 'Temporal graph context, lineage and source quality.',
    skills: ['data.graph_context', 'data.source_quality'],
    mayWrite: false,
  },
  policy: {
    id: 'agent:policy',
    role: 'policy',
    purpose: 'Checks a plan against policy before anything runs.',
    skills: ['policy.review_plan'],
    mayWrite: false,
  },
  monitoring: {
    id: 'agent:monitoring',
    role: 'monitoring',
    purpose: 'Health: flag debt, open conflicts, run failures.',
    skills: ['monitor.health'],
    mayWrite: false,
  },
  optimization: {
    id: 'agent:optimization',
    role: 'optimization',
    purpose: 'Cheapest repair of the record.',
    skills: ['optimize.repair_plan'],
    mayWrite: false,
  },
};

export type Effect = 'allow' | 'deny' | 'require_approval';

export interface PolicyRule {
  id: string;
  effect: Effect;
  description: string;
  match: {
    access?: 'read' | 'write';
    agent?: AgentRole;
    skill?: string;
    consequential?: boolean;
  };
  /** Deny unless every listed input field matches its pattern. */
  inputConstraints?: Record<string, string>;
}

/** The default policy, as data. Tenants can add rules; these cannot be removed. */
export const BASE_POLICY: PolicyRule[] = [
  {
    id: 'P-READ',
    effect: 'allow',
    description: 'Exposed read skills may run.',
    match: { access: 'read' },
  },
  {
    id: 'P-WRITE-APPROVAL',
    effect: 'require_approval',
    description: 'Every write needs a person other than the requester to approve the exact input.',
    match: { access: 'write' },
  },
  {
    id: 'P-ISSUE-KEY',
    effect: 'allow',
    description: 'Issue keys must be well-formed Jira keys.',
    match: { skill: 'research.analyze_issue' },
    inputConstraints: { issueKey: '^[A-Z][A-Z0-9]{0,9}-\\d{1,7}$' },
  },
];

export interface PolicyDecision {
  effect: Effect;
  ruleIds: string[];
  reason: string;
}

export function decide(
  rules: PolicyRule[],
  call: {
    agent: AgentRole;
    skill: string;
    access: 'read' | 'write';
    consequential: boolean;
    input: Record<string, unknown>;
  },
): PolicyDecision {
  const exposed = AGENTS[call.agent]?.skills.includes(call.skill);
  if (!exposed)
    return { effect: 'deny', ruleIds: ['EXPOSURE'], reason: `${call.agent} is not exposed to ${call.skill}` };
  if (call.access === 'write' && !AGENTS[call.agent].mayWrite)
    return { effect: 'deny', ruleIds: ['IDENTITY'], reason: `${call.agent} may not write` };

  const hits = rules.filter(
    (r) =>
      (r.match.access === undefined || r.match.access === call.access) &&
      (r.match.agent === undefined || r.match.agent === call.agent) &&
      (r.match.skill === undefined || r.match.skill === call.skill) &&
      (r.match.consequential === undefined || r.match.consequential === call.consequential),
  );
  for (const r of hits) {
    for (const [field, pattern] of Object.entries(r.inputConstraints ?? {})) {
      const v = call.input[field];
      if (typeof v !== 'string' || !new RegExp(pattern).test(v))
        return {
          effect: 'deny',
          ruleIds: [r.id],
          reason: `input "${field}" violates ${r.id}: ${r.description}`,
        };
    }
  }
  const deny = hits.find((r) => r.effect === 'deny');
  if (deny) return { effect: 'deny', ruleIds: [deny.id], reason: deny.description };
  const approval = hits.filter((r) => r.effect === 'require_approval');
  if (approval.length || call.consequential)
    return {
      effect: 'require_approval',
      ruleIds: approval.length ? approval.map((r) => r.id) : ['CONSEQUENTIAL'],
      reason: approval[0]?.description ?? 'consequential skill',
    };
  const allow = hits.filter((r) => r.effect === 'allow');
  if (allow.length) return { effect: 'allow', ruleIds: allow.map((r) => r.id), reason: 'allowed' };
  return { effect: 'deny', ruleIds: ['DEFAULT-DENY'], reason: 'no rule allows this call' };
}

// ---------------------------------------------------------------------------
// Capabilities: progressive rollout, targeting, kill switch, rollback history
// ---------------------------------------------------------------------------

export interface Capability {
  key: string;
  description: string;
  /** Global off switch, checked on every call, not only at planning time. */
  killed: boolean;
  /** 0..100: share of requesters (stable hash bucket) who get it. */
  percent: number;
  users: string[];
  teams: string[];
  /** Minimum evaluation score to keep rolling out. */
  minScore: number;
  history: Array<{ at: string; by: string; change: string }>;
}

export function bucket(key: string, user: string): number {
  return fnv(`${key}\u0000${user}`) % 100;
}

export function capabilityOn(c: Capability | undefined, user: string, teams: string[] = []): boolean {
  if (!c) return true; // skills without a capability record are generally available
  if (c.killed) return false;
  if (c.users.includes(user) || teams.some((t) => c.teams.includes(t))) return true;
  return bucket(c.key, user) < c.percent;
}
