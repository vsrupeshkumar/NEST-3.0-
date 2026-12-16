/**
 * The check before a live run: does Meko take every call the court makes?
 *
 * The court's calls are read from a run on the in-memory stand-in, so the check
 * follows the court as it changes and never keeps a second list. Meko's side is
 * its own `tools/list`: each tool's argument schema. A mismatch found here costs
 * nothing; found halfway through a live run, it can leave a datapack with half a
 * record. Meko Cloud refuses an argument a tool does not take, so an unknown
 * argument is a failure, not a warning.
 */
import type { Json, McpTool, MekoTools } from './client';
import { findDatapack } from './court';

/** What the court sent one tool over a run. */
export interface ToolUsage {
  calls: number;
  /** Each argument sent, with the JSON types of its values. */
  args: Map<string, Set<string>>;
  /** The arguments sent in every call, not just some. */
  always: Set<string>;
}

export interface ToolCheck {
  tool: string;
  ok: boolean;
  /** Meko does not offer the tool. */
  missing: boolean;
  /** Arguments the court sends that the tool does not take. */
  unknown: string[];
  /** Arguments the tool requires that the court leaves out of some call. */
  required: string[];
  /** Arguments sent with a type the tool does not take. */
  types: { arg: string; sent: string[]; takes: string[] }[];
  /** The tool's schema lists no arguments, so only its required ones could be checked. */
  unlisted: boolean;
}

/** The JSON Schema type of a value; a whole number is an `integer`. */
export function jsonType(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v;
}

/** What each tool was sent, from the calls of a run. An undefined value is never sent, so it is left out. */
export function usageOf(calls: readonly { tool: string; args: Json }[]): Map<string, ToolUsage> {
  const out = new Map<string, ToolUsage>();
  for (const { tool, args } of calls) {
    const sent = Object.entries(args).filter(([, v]) => v !== undefined);
    let u = out.get(tool);
    if (!u) {
      u = { calls: 0, args: new Map(), always: new Set(sent.map(([k]) => k)) };
      out.set(tool, u);
    }
    u.calls++;
    for (const [k, v] of sent) {
      const types = u.args.get(k) ?? new Set<string>();
      types.add(jsonType(v));
      u.args.set(k, types);
    }
    const names = new Set(sent.map(([k]) => k));
    for (const k of [...u.always]) if (!names.has(k)) u.always.delete(k);
  }
  return out;
}

/** The types a property's schema takes, or null when it takes anything. */
export function schemaTypes(schema: unknown): Set<string> | null {
  if (!schema || typeof schema !== 'object') return null;
  const s = schema as Json;
  const out = new Set<string>();
  if (typeof s.type === 'string') out.add(s.type);
  else if (Array.isArray(s.type)) for (const t of s.type) if (typeof t === 'string') out.add(t);
  for (const key of ['anyOf', 'oneOf']) {
    const alts = s[key];
    if (!Array.isArray(alts)) continue;
    for (const alt of alts) {
      const t = schemaTypes(alt);
      // One alternative that takes anything makes the whole property take anything.
      if (t === null) return null;
      for (const x of t) out.add(x);
    }
  }
  return out.size ? out : null;
}

const takesType = (takes: Set<string>, sent: string): boolean =>
  takes.has(sent) || (sent === 'integer' && takes.has('number'));

const byCodePoint = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Compares what the court sends each tool with the tool's schema, one result per tool the court uses. */
export function checkTools(usage: Map<string, ToolUsage>, tools: readonly McpTool[]): ToolCheck[] {
  const offered = new Map(tools.map((t) => [t.name, t]));
  return [...usage.keys()].sort(byCodePoint).map((name): ToolCheck => {
    const used = usage.get(name)!;
    const tool = offered.get(name);
    const base: ToolCheck = {
      tool: name,
      ok: false,
      missing: false,
      unknown: [],
      required: [],
      types: [],
      unlisted: false,
    };
    if (!tool) return { ...base, missing: true };
    const schema = tool.inputSchema ?? {};
    const required = (Array.isArray(schema.required) ? schema.required : [])
      .filter((r): r is string => typeof r === 'string' && !used.always.has(r))
      .sort(byCodePoint);
    const props =
      schema.properties && typeof schema.properties === 'object' ? (schema.properties as Json) : null;
    if (!props || Object.keys(props).length === 0)
      return { ...base, ok: required.length === 0, required, unlisted: true };
    const unknown = [...used.args.keys()].filter((a) => !Object.hasOwn(props, a)).sort(byCodePoint);
    const types: ToolCheck['types'] = [];
    for (const arg of [...used.args.keys()].sort(byCodePoint)) {
      if (!Object.hasOwn(props, arg)) continue;
      const takes = schemaTypes(props[arg]);
      if (!takes) continue;
      const sent = [...used.args.get(arg)!].sort(byCodePoint);
      if (sent.some((t) => !takesType(takes, t)))
        types.push({ arg, sent, takes: [...takes].sort(byCodePoint) });
    }
    return {
      ...base,
      ok: unknown.length === 0 && required.length === 0 && types.length === 0,
      unknown,
      required,
      types,
    };
  });
}

/** One line for a person: the tool and, when it does not match, why. */
export function describeCheck(c: ToolCheck): string {
  if (c.missing) return `${c.tool}: Meko does not offer this tool`;
  const why: string[] = [];
  if (c.unknown.length) why.push(`does not take ${c.unknown.join(', ')}`);
  if (c.required.length) why.push(`requires ${c.required.join(', ')}, which the court leaves out`);
  for (const t of c.types)
    why.push(`${t.arg} is sent as ${t.sent.join(' or ')}; Meko takes ${t.takes.join(' or ')}`);
  if (why.length) return `${c.tool}: ${why.join('; ')}`;
  return c.unlisted ? `${c.tool} (Meko lists no arguments for it, so they could not be compared)` : c.tool;
}

/** What the check needs from a live Meko: the handshake, `tools/list`, and tool calls. */
export interface LiveMeko extends MekoTools {
  initialize(): Promise<Json>;
  listTools(): Promise<McpTool[]>;
}

export interface LiveCheck {
  /** Meko's name and version, as its handshake gives them; empty when it gives neither. */
  server: string;
  protocolVersion: string | null;
  /** How many tools Meko offers. */
  offered: number;
  /** One per tool the court uses. */
  checks: ToolCheck[];
  ok: boolean;
  /** The id of the datapack with this name, or null when the first run will make it. */
  datapack: string | null;
}

/**
 * Checks a live Meko against what the court sends, without writing: a handshake,
 * `tools/list`, and one `datapack_list` to look the datapack up by name.
 */
export async function checkLiveMeko(
  meko: LiveMeko,
  usage: Map<string, ToolUsage>,
  datapackName: string,
): Promise<LiveCheck> {
  const init = await meko.initialize();
  const info = init.serverInfo && typeof init.serverInfo === 'object' ? (init.serverInfo as Json) : {};
  const server = [info.name, info.version].filter((x) => typeof x === 'string' && x).join(' ');
  const tools = await meko.listTools();
  const checks = checkTools(usage, tools);
  return {
    server,
    protocolVersion: typeof init.protocolVersion === 'string' ? init.protocolVersion : null,
    offered: tools.length,
    checks,
    ok: checks.every((c) => c.ok),
    datapack: await findDatapack(meko, datapackName),
  };
}
