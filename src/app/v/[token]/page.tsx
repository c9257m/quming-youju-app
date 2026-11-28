import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { VoteBallot } from "@/components/VoteBallot";
import { repository } from "@/lib/repositories";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "取名有据 · 家庭投票",
  robots: { index: false, follow: false }
};

/* 公开投票页：只渲染候选姓名，不含出生信息、排盘与订单 */
export default async function VotePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const link = await repository.getVoteLink(token);
  if (!link || !link.candidates.length) notFound();

  return (
    <div className="app">
      <main className="view" style={{ paddingTop: 28, paddingBottom: 40 }}>
        <div className="report-head">
          <div className="seal-lg rh-seal">
            家庭
            <br />
            投票
          </div>
          <div className="rh-name" style={{ fontSize: 32, letterSpacing: ".1em" }}>
            选一个名字
          </div>
          <div className="rh-sub">这里只显示候选姓名，看不到出生信息与排盘</div>
        </div>

        <VoteBallot token={token} candidates={link.candidates} />

        <div className="share-note">
          每位家人用自己的称呼投票；同一称呼再次提交会覆盖上一票，不会重复计数。
        </div>
        <div className="footer-note">来源：取名有据 · 家族协作版 · 家庭投票</div>
      </main>
    </div>
  );
}
