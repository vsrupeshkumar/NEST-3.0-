/**
 * The larger language reader: Qwen3 4B (Apache 2.0) in the build made for processors. It asks the same question as the
 * one in the browser (src/safety/language-model.ts), needs no graphics card, and sends no case anywhere. The first run
 * downloads about 2.9 GB, checks it against the sums below, and keeps it.
 */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { AutoTokenizer } from '@huggingface/transformers';
import { InferenceSession, Tensor } from 'onnxruntime-node';

export const LARGE = {
  id: 'onnx-community/Qwen3-4B-ONNX',
  revision: 'ca652ef636e8b121ff4a1607c37ab578cb866987',
  build: 'onnxruntime/cpu_and_mobile/cpu-int4-kld-block-128',
};
const SUMS = {
  'model.onnx': 'b4547cf9327bd532cb81703cf013f958117ba5a3e5a81c7c79a33aba534ff337',
  'model.onnx.data': 'd6003acd70841b99a44ce4c21d13dc42244e3ec3b7c12d70919f9b55440bbc45',
};
const LAYERS = 36;
const ASK = 'According to the report, is the statement true? Answer Yes or No.';

async function fetched(dir: string): Promise<string> {
  mkdirSync(dir, { recursive: true });
  for (const [name, sum] of Object.entries(SUMS)) {
    const to = join(dir, name);
    if (existsSync(to)) continue;
    process.stderr.write(`Downloading ${name}\n`);
    const res = await fetch(
      `https://huggingface.co/${LARGE.id}/resolve/${LARGE.revision}/${LARGE.build}/${name}`,
    );
    if (!res.ok || !res.body) throw new Error(`${name} could not be downloaded: ${res.status}`);
    await pipeline(Readable.fromWeb(res.body as never), createWriteStream(`${to}.part`));
    const hash = createHash('sha256');
    await pipeline(createReadStream(`${to}.part`), hash);
    if (hash.digest('hex') !== sum) throw new Error(`${name} did not arrive whole. Run this again.`);
    renameSync(`${to}.part`, to);
  }
  return join(dir, 'model.onnx');
}

export interface LargeReader {
  /** One number to a statement: above zero leans to "true", below to "false". */
  read: (narrative: string, statements: readonly string[]) => Promise<number[]>;
}
export async function loadLargeReader(
  threads = 4,
  dir = process.env['LARGE_READER_DIR'] ?? join(homedir(), '.cache', 'contextcourt', 'qwen3-4b'),
): Promise<LargeReader> {
  const session = await InferenceSession.create(await fetched(dir), { intraOpNumThreads: threads });
  const tok = await AutoTokenizer.from_pretrained(LARGE.id, { revision: LARGE.revision });
  const encode = (s: string): number[] => tok.encode(s, { add_special_tokens: false });
  const first = (words: string[]): number[] => [...new Set(words.map((w) => encode(w)[0]!))];
  const [yes, no] = [first(['Yes', 'yes']), first(['No', 'no'])];
  const step = (ids: number[], past: InferenceSession.OnnxValueMapType | null, before: number) => {
    const length = before + ids.length;
    const feeds: Record<string, Tensor> = {
      input_ids: new Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]),
      attention_mask: new Tensor('int64', new BigInt64Array(length).fill(1n), [1, length]),
    };
    for (let i = 0; i < LAYERS; i++)
      for (const k of ['key', 'value'])
        feeds[`past_key_values.${i}.${k}`] = past
          ? (past[`present.${i}.${k}`] as Tensor)
          : new Tensor('float32', new Float32Array(0), [1, 8, 0, 128]);
    return session.run(feeds);
  };
  return {
    async read(narrative, statements) {
      const head = encode(`<|im_start|>user\nReport:\n${narrative}\n\nStatement:`);
      const seen = await step(head, null, 0);
      const leans: number[] = [];
      for (const s of statements) {
        const out = await step(
          encode(` ${s}.\n${ASK}<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n`),
          seen,
          head.length,
        );
        const logits = out['logits'] as Tensor;
        const [, length, size] = logits.dims as [number, number, number];
        const at = (i: number): number => Number(logits.data[(length - 1) * size + i]);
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
