import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ListenButton } from "@/components/ListenButton";
import { repository } from "@/lib/repositories";
import type { SharePayload } from "@/lib/share";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "取名有据 · 姓名文化参考",
  robots: { index: false, follow: false }
};

/* 公开分享页：服务端渲染脱敏数据，不包含出生信息与订单 */
export default async function SharePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const share = await repository.getShare(token);
  if (!share) notFound();

  const payload = share.payload as SharePayload;

  return (
    <div className="app">
      <main className="view" style={{ paddingTop: 28, paddingBottom: 40 }}>
        <div className="report-head">
          <div className="seal-lg rh-seal">
            取名
            <br />
            有据
          </div>
          <div className="rh-name">{payload.name}</div>
          <div
            className="rh-py mono"
            style={{ fontSize: 14, color: "var(--muted)", letterSpacing: ".12em", marginTop: 4 }}
          >
            {payload.pinyin}
          </div>
          <ListenButton text={payload.name} />
          <div className="rh-sub">脱敏分享视图</div>
        </div>

        <div className="report-sec">
          <div className="rs-h">
            <span className="rs-n">字</span>字义
          </div>
          <div className="rs-b">{payload.meaning}</div>
        </div>
        <div className="report-sec">
          <div className="rs-h">
            <span className="rs-n">源</span>出处
          </div>
          <div className="rs-b">{payload.sources}</div>
        </div>
        <div className="report-sec">
          <div className="rs-h">
            <span className="rs-n">写</span>寓意写法
          </div>
          <div className="rs-b">{payload.promLabel}</div>
        </div>

        <div className="share-note">此视图已脱敏：不含出生时间、出生地、排盘、订单与评审理由。</div>
        <div className="disclaimer">{payload.disclaimer}</div>
        <div className="footer-note">来源：取名有据 · 姓名文化参考 · 字库 {payload.charLibVersion}</div>
      </main>
    </div>
  );
}
