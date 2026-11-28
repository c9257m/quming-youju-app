import type { VoteRecord, VoteTally } from "./repositories";

/* 计分口径：首选 3 分、次选 2 分、第三 1 分。
   同一份投票里重复出现的名字只算一次，避免家长用同一昵称把票数叠加。 */
const RANK_POINTS = [3, 2, 1];

/* 把原始的家人投票汇总成排名：先比总分，再比首选票数，最后按候选原始顺序兜底 */
export function tallyVotes(candidates: string[], votes: VoteRecord[]): VoteTally[] {
  const ordered = candidates.filter((name, index) => candidates.indexOf(name) === index);
  const map = new Map<string, VoteTally>();
  for (const name of ordered) {
    map.set(name, { name, score: 0, firstCount: 0, votes: 0 });
  }

  for (const vote of votes) {
    const seen = new Set<string>();
    (vote.ranking || []).forEach((name, index) => {
      const entry = map.get(name);
      if (!entry || seen.has(name)) return;
      seen.add(name);
      entry.score += RANK_POINTS[index] || 1;
      entry.votes += 1;
      if (index === 0) entry.firstCount += 1;
    });
  }

  return [...map.values()].sort(
    (a, b) =>
      b.score - a.score ||
      b.firstCount - a.firstCount ||
      ordered.indexOf(a.name) - ordered.indexOf(b.name)
  );
}
