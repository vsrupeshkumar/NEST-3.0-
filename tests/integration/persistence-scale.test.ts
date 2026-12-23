/**
 * Persisting a large analysis (0.11.0). Before, every finding was written
 * with its own KVS call and the case record listed every finding id: a
 * 2,000-comment issue meant ~49,000 sequential writes and a ~1 MB case
 * record, above Forge KVS's value size limit, so the analysis could not be
 * stored at all. Now a case keeps the most important CASE_FINDING_CAP
 * findings, counts the rest, and writes and reads them in batches.
 */
import { describe, expect, it } from 'vitest';
import {
  CASE_CONFLICT_CAP,
  CASE_FINDING_CAP,
  KVS_BATCH_SIZE,
  findingsToStore,
  getMany,
  persistAnalysisResult,
  rankFindings,
  setMany,
} from '../../src/service/cases';
import { KvsCaseRepository, type CaseRecord } from '../../src/storage/caseStore';
import {
  analyzeWorkload,
  batchingKvs,
  countingKvs,
  mixedWorkload,
  threadWorkload,
} from '../../benchmarks/scale-bench';

/** Forge KVS rejects values above 240 KiB. */
const FORGE_VALUE_LIMIT_BYTES = 240 * 1024;

describe('persisting a 2,000-comment analysis', () => {
  const { result } = analyzeWorkload(threadWorkload(2000));

  it('fits Forge storage: bounded case record, batched writes, nothing silently dropped', async () => {
    expect(result.findings).toHaveLength(49018);
    const kvs = batchingKvs();
    const stored = await persistAnalysisResult('scale', 'u1', 'SCALE-1', result, kvs as never);
    const persistTrips = kvs.stats.roundTrips;

    expect(stored).toMatchObject({
      caseId: 'case-scale-1',
      storedFindings: CASE_FINDING_CAP,
      omittedFindings: 49018 - CASE_FINDING_CAP,
      conflicts: 10,
    });
    const record = (await new KvsCaseRepository(kvs as never).get('scale', 'case-scale-1')) as CaseRecord;
    expect(record.findingIds).toHaveLength(CASE_FINDING_CAP);
    expect(record.findingCount).toBe(49018);
    expect(record.omittedFindings).toBe(49018 - CASE_FINDING_CAP);
    expect(record.title).toBe('SCALE-1: 49018 contradiction finding(s)');
    expect(kvs.stats.largestValueBytes).toBeLessThan(FORGE_VALUE_LIMIT_BYTES);
    expect(kvs.stats.largestBatch).toBeLessThanOrEqual(KVS_BATCH_SIZE);
    // 25 batch writes + case get + case put, instead of 49,018 + 2 calls.
    expect(persistTrips).toBe(Math.ceil(CASE_FINDING_CAP / KVS_BATCH_SIZE) + 2);
    for (const id of record.findingIds) expect(kvs.data.has(`finding:scale:${id}`)).toBe(true);
  });

  it('keeps the most important findings: verified first, then the most severe', () => {
    const ranked = rankFindings(result.findings);
    const kept = ranked.slice(0, CASE_FINDING_CAP);
    const dropped = ranked.slice(CASE_FINDING_CAP);
    const order = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
    const worstKept = Math.max(...kept.map((f) => order.indexOf(f.severity)));
    const bestDropped = Math.min(...dropped.map((f) => order.indexOf(f.severity)));
    expect(kept.every((f) => f.status === 'VERIFIED_CONTRADICTION')).toBe(true);
    expect(worstKept).toBeLessThanOrEqual(bestDropped);
  });

  it('reads a stored case back in batches', async () => {
    const kvs = batchingKvs();
    await persistAnalysisResult('scale', 'u1', 'SCALE-1', result, kvs as never);
    const record = (await new KvsCaseRepository(kvs as never).get('scale', 'case-scale-1')) as CaseRecord;
    kvs.stats.roundTrips = 0;
    const found = await getMany(
      kvs as never,
      record.findingIds.map((id) => `finding:scale:${id}`),
    );
    expect(found.size).toBe(CASE_FINDING_CAP);
    expect(kvs.stats.roundTrips).toBe(Math.ceil(CASE_FINDING_CAP / KVS_BATCH_SIZE));
  });
});

describe('conflicts in the case record (0.12.0)', () => {
  it('every stored conflict keeps its representative finding, within Forge limits', async () => {
    const { propositions, result } = analyzeWorkload(mixedWorkload(1136));
    const kvs = batchingKvs();
    const stored = await persistAnalysisResult('scale', 'u1', 'MIX-9', result, kvs as never, propositions);
    const record = (await new KvsCaseRepository(kvs as never).get('scale', 'case-mix-9')) as CaseRecord;
    expect(stored!.conflicts).toBeGreaterThan(50);
    expect(record.conflicts!.length).toBe(Math.min(stored!.conflicts, CASE_CONFLICT_CAP));
    const ids = new Set(record.findingIds);
    for (const g of record.conflicts!) expect(ids.has(g.representativeFindingId)).toBe(true);
    expect(kvs.stats.largestValueBytes).toBeLessThan(FORGE_VALUE_LIMIT_BYTES);
  });

  it('a 2,000-comment issue is 10 conflicts', async () => {
    const { propositions, result } = analyzeWorkload(threadWorkload(2000));
    const kvs = batchingKvs();
    await persistAnalysisResult('scale', 'u1', 'T-9', result, kvs as never, propositions);
    const record = (await new KvsCaseRepository(kvs as never).get('scale', 'case-t-9')) as CaseRecord;
    expect(record.conflicts).toHaveLength(10);
    expect(record.conflicts!.reduce((n, g) => n + g.findingCount, 0)).toBe(49018);
    expect(record).not.toHaveProperty('conflictCount');
  });
});

describe('case bookkeeping', () => {
  it('case severity is the most severe finding (it was always LOW before 0.11.0)', async () => {
    const { result } = analyzeWorkload(mixedWorkload(284));
    const order = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
    const worst = result.findings
      .map((f) => f.severity)
      .sort((a, b) => order.indexOf(a) - order.indexOf(b))[0];
    expect(worst).not.toBe('LOW');
    const kvs = countingKvs();
    await persistAnalysisResult('scale', 'u1', 'MIX-1', result, kvs as never);
    const record = await new KvsCaseRepository(kvs as never).get('scale', 'case-mix-1');
    expect(record?.severity).toBe(worst);
  });

  it('small analyses are stored whole, with no omission fields', async () => {
    const { result } = analyzeWorkload(threadWorkload(30));
    expect(result.findings.length).toBeLessThan(CASE_FINDING_CAP);
    const kvs = batchingKvs();
    const stored = await persistAnalysisResult('scale', 'u1', 'SMALL-1', result, kvs as never);
    expect(stored?.omittedFindings).toBe(0);
    const record = await new KvsCaseRepository(kvs as never).get('scale', 'case-small-1');
    expect(record?.findingIds).toEqual(result.findings.map((f) => f.findingId));
    expect(record).not.toHaveProperty('omittedFindings');
  });

  it('re-analysis over the cap keeps the newest analysis first and stays bounded', async () => {
    const kvs = batchingKvs();
    const first = analyzeWorkload(mixedWorkload(284)).result;
    await persistAnalysisResult('scale', 'u1', 'RE-1', first, kvs as never);
    const { result: second, propositions } = analyzeWorkload(threadWorkload(800));
    await persistAnalysisResult('scale', 'u1', 'RE-1', second, kvs as never, propositions);
    const record = (await new KvsCaseRepository(kvs as never).get('scale', 'case-re-1')) as CaseRecord;
    expect(record.findingIds).toHaveLength(CASE_FINDING_CAP);
    expect(record.findingIds).toEqual(findingsToStore(second.findings, propositions).map((f) => f.findingId));
  });
});

describe('batched KVS helpers', () => {
  const items = Array.from({ length: 45 }, (_, i) => ({ key: `k${i}`, value: { i } }));

  it('writes in chunks of KVS_BATCH_SIZE and retries keys a batch reports as failed', async () => {
    const kvs = batchingKvs();
    const realBatch = kvs.batchSet.bind(kvs);
    kvs.batchSet = async (chunk) => {
      const res = await realBatch(chunk.filter((c) => c.key !== 'k7'));
      return chunk.some((c) => c.key === 'k7') ? { ...res, failedKeys: [{ key: 'k7' }] } : res;
    };
    await setMany(kvs as never, items);
    expect(kvs.data.size).toBe(45);
    expect(kvs.data.get('k7')).toEqual({ i: 7 });
    expect(kvs.stats.roundTrips).toBe(3 + 1);
  });

  it('falls back to one call per key without batch support', async () => {
    const kvs = countingKvs();
    await setMany(kvs as never, items);
    expect(kvs.stats.roundTrips).toBe(45);
    const got = await getMany(kvs as never, ['k1', 'missing', 'k44']);
    expect([...got.keys()]).toEqual(['k1', 'k44']);
  });

  it('batched reads fall back to single reads for failed keys', async () => {
    const kvs = batchingKvs();
    await setMany(kvs as never, items);
    const realGet = kvs.batchGet.bind(kvs);
    kvs.batchGet = async (chunk) => {
      const res = await realGet(chunk);
      return {
        successfulKeys: res.successfulKeys.filter((r) => r.key !== 'k3'),
        failedKeys: [{ key: 'k3' }],
      };
    };
    const got = await getMany(kvs as never, ['k1', 'k3']);
    expect(got.get('k3')).toEqual({ i: 3 });
  });
});
