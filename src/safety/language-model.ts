/**
 * The language reader: an open model (Qwen, Apache 2.0) that runs on the reader's own machine, in this tab. It is asked
 * one thing: whether a statement is true according to the report. It writes nothing, so it cannot make anything up;
 * what comes back is how strongly it leans to yes over no. No report is sent anywhere. Only the model is downloaded.
 */
import type { Statement } from './statements';
import type { SafetyCase } from './types';

export const MODEL = {
  id: 'onnx-community/Qwen3.5-2B-ONNX',
  revision: '315216e893038beefcc6eba41ac168913dd0d879',
};
/** The part of WebGPU used here. TypeScript's own library does not have it yet. */
interface Gpu {
  requestAdapter: () => Promise<{ features: { has: (name: string) => boolean } } | null>;
}
/**
 * The graphics card this browser can use, if there is one, and the build of the model that fits it. A card without
 * 16-bit numbers needs the larger build.
 */
export async function graphicsCard(): Promise<{ dtype: 'q4' | 'q4f16' } | null> {
  const gpu = typeof navigator === 'undefined' ? undefined : (navigator as { gpu?: Gpu }).gpu;
  const card = await gpu?.requestAdapter().catch(() => null);
  return card ? { dtype: card.features.has('shader-f16') ? 'q4f16' : 'q4' } : null;
}
export type Lean = number;
export interface LanguageModel {
  /** One number to a statement: above zero leans to "true", below to "false". */
  read: (c: SafetyCase, statements: readonly Statement[]) => Promise<Lean[]>;
}

const ASK = 'According to the report, is the statement true? Answer Yes or No.';

export async function loadLanguageModel(
  onProgress: (share: number) => void = () => {},
  where: {
    device?: 'webgpu' | 'wasm' | 'cpu';
    dtype?: 'q4' | 'q4f16';
    threads?: number;
    cache?: string;
  } = {},
): Promise<LanguageModel> {
  const { AutoModelForCausalLM, AutoTokenizer, DynamicCache, Tensor, env } =
    await import('@huggingface/transformers');
  if (where.cache) env.cacheDir = where.cache;
  const card = await graphicsCard();
  const at = { revision: MODEL.revision };
  const tok = await AutoTokenizer.from_pretrained(MODEL.id, at);
  const model = await AutoModelForCausalLM.from_pretrained(MODEL.id, {
    ...at,
    ...(where.device ? { device: where.device } : card ? { device: 'webgpu' as const } : {}),
    dtype: where.dtype ?? card?.dtype ?? 'q4',
    ...(where.threads ? { session_options: { intraOpNumThreads: where.threads } } : {}),
    progress_callback: (p) => {
      if (p.status === 'progress_total') onProgress(p.progress / 100);
    },
  });
  const encode = (s: string): number[] => tok.encode(s, { add_special_tokens: false });
  const first = (words: string[]): number[] => [...new Set(words.map((w) => encode(w)[0]!))];
  const [yes, no] = [first(['Yes', 'yes']), first(['No', 'no'])];
  type Out = Record<string, InstanceType<typeof Tensor>>;
  const step = async (ids: number[], past: unknown, before: number): Promise<Out> => {
    const length = before + ids.length;
    return (await model({
      input_ids: new Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]),
      attention_mask: new Tensor('int64', new BigInt64Array(length).fill(1n), [1, length]),
      ...(past ? { past_key_values: past } : {}),
    })) as Out;
  };
  const PAST: Array<[RegExp, string]> = [
    [/^present_/, 'past_'],
    [/^present/, 'past_key_values'],
  ];
  return {
    async read(c, statements) {
      // The report is read once, and what was made of it is used again for every statement.
      const head = encode(`<|im_start|>user\nReport:\n${c.narrative}\n\nStatement:`);
      const seen = await step(head, null, 0);
      const past = new DynamicCache(
        Object.fromEntries(
          Object.entries(seen)
            .filter(([k]) => k.startsWith('present'))
            .map(([k, v]) => {
              const [from, to] = PAST.find(([re]) => re.test(k))!;
              return [k.replace(from, to), v];
            }),
        ) as never,
      );
      const leans: Lean[] = [];
      for (const s of statements) {
        const out = await step(
          encode(` ${s.text}.\n${ASK}<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n`),
          past,
          head.length,
        );
        const logits = (await out['logits']!.to('float32')) as unknown as {
          dims: number[];
          data: Float32Array;
        };
        const [, length, size] = logits.dims as [number, number, number];
        const at = (i: number): number => logits.data[(length - 1) * size + i]!;
        const sum = (ids: number[]): number => {
          const top = Math.max(...ids.map(at));
          return top + Math.log(ids.reduce((t, i) => t + Math.exp(at(i) - top), 0));
        };
        leans.push(Math.round((sum(yes) - sum(no)) * 1000) / 1000);
      }
      return leans;
    },
  };
}
