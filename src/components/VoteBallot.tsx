"use client";

import { useState } from "react";

type VoteTallyItem = {
  name: string;
  score: number;
  firstCount: number;
  votes: number;
};

type VoteBallotProps = {
  /** 投票链接 token，提交时回传给服务端 */
  token: string;
  /** 只包含通过盲评的候选姓名，顺序即展示顺序 */
  candidates: string[];
};

/* 家人投票表单：点名字按偏好顺序排入，第一个是首选。
   服务端按 3 / 2 / 1 计分；同一昵称重复提交会覆盖旧票，所以允许改主意。 */
export function VoteBallot({ token, candidates }: VoteBallotProps) {
  const [voter, setVoter] = useState("");
  const [ranking, setRanking] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [tally, setTally] = useState<VoteTallyItem[] | null>(null);
  const [voterCount, setVoterCount] = useState(0);

  /* 点击候选名：未入选则追加到末尾，已入选则移除并让后续名次前移 */
  function toggleName(name: string) {
    setRanking(function (current) {
      if (current.indexOf(name) >= 0) return current.filter((item) => item !== name);
      if (current.length >= 3) return current;
      return [...current, name];
    });
  }

  /* 提交投票：失败时把服务端文案直接呈现，不静默吞掉 */
  async function submit() {
    if (!voter.trim()) {
      setError("请先填一个称呼，方便家人区分是谁投的");
      return;
    }
    if (!ranking.length) {
      setError("至少选一个名字");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const response = await fetch(`/api/vote/${token}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ voter: voter.trim(), ranking })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "提交失败，请稍后重试");
      setTally(data.votes || []);
      setVoterCount(data.voterCount || 0);
    } catch (e) {
      setError(e instanceof Error ? e.message : "提交失败，请稍后重试");
    } finally {
      setSubmitting(false);
    }
  }

  /* 已提交：显示汇总排名，并允许同一昵称改票 */
  if (tally) {
    return (
      <div className="vote-done">
        <div className="h3">已记录「{voter.trim()}」的一票</div>
        <div className="small mt4" style={{ color: "var(--ink-2)", lineHeight: 1.7 }}>
          当前共 {voterCount} 位家人投票。排名按首选 3 分、次选 2 分、第三 1 分累计。
        </div>
        <div className="vote-board">
          {tally.map((item, index) => (
            <div className="vote-board-row" key={item.name}>
              <span className="vb-no">{String(index + 1).padStart(2, "0")}</span>
              <span className="vb-name">{item.name}</span>
              <span className="vb-score">
                {item.score} 分 · 首选 {item.firstCount} 票
              </span>
            </div>
          ))}
        </div>
        <button
          type="button"
          className="btn block mt16"
          onClick={() => {
            setTally(null);
            setRanking([]);
          }}
        >
          我还要改票
        </button>
      </div>
    );
  }

  return (
    <div className="vote-form">
      <label className="vote-field">
        <span>你的称呼</span>
        <input
          value={voter}
          maxLength={12}
          placeholder="例如：外婆、爸爸"
          onChange={(event) => setVoter(event.target.value)}
        />
      </label>

      <div className="vote-field">
        <span>按喜欢程度依次点选，最多 3 个</span>
        <div className="vote-chips">
          {candidates.map((name) => {
            const index = ranking.indexOf(name);
            return (
              <button
                type="button"
                key={name}
                className={"vote-chip" + (index >= 0 ? " on" : "")}
                onClick={() => toggleName(name)}
              >
                <span className="vc-name">{name}</span>
                {index >= 0 ? <span className="vc-rank">{index + 1}</span> : null}
              </button>
            );
          })}
        </div>
      </div>

      <div className="vote-hint">
        你目前的选择：{ranking.length ? ranking.join(" → ") : "尚未选择"}
      </div>
      {error ? <div className="vote-error">{error}</div> : null}

      <button type="button" className="btn primary block mt12" disabled={submitting} onClick={submit}>
        {submitting ? "提交中…" : "提交这一票"}
      </button>
    </div>
  );
}
