import { NextResponse } from "next/server";
import { ApiError, handleRouteError } from "@/lib/http";
import { buildBundlePdf } from "@/lib/pdf";
import { assertRateLimit } from "@/lib/rate-limit";
import { repository } from "@/lib/repositories";
import { getOwnerId } from "@/lib/session";
import { approvedNames, versionsComplete } from "@/lib/share";
import { assertFamilyPlan } from "@/lib/tiers";
import { tallyVotes } from "@/lib/vote";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/* 家族档案 PDF：仅家族协作版可用，把全部通过候选与投票结果合并成一份 */
export async function GET(request: Request, context: RouteContext) {
  try {
    assertRateLimit(request, "report", { limit: 10 });
    const ownerId = await getOwnerId();
    const { id } = await context.params;

    const project = await repository.getProjectForOwner(ownerId, id);
    if (!project) throw new ApiError(404, "PROJECT_NOT_FOUND", "项目不存在或已过期");

    assertFamilyPlan(project.plan, "家族档案");
    if (!versionsComplete()) {
      throw new ApiError(409, "VERSIONS_INCOMPLETE", "版本信息不完整，暂不能生成家族档案");
    }

    const candidates = approvedNames(project);
    const order = await repository.getLatestPaidOrder(project.id);
    /* 还没有投票链接时也允许导出，档案里会说明「尚未收到投票」 */
    const link = await repository.ensureVoteLink(project.id, candidates);
    const ballots = await repository.listVotes(link.token);
    const pdf = await buildBundlePdf(project, order, tallyVotes(candidates, ballots), ballots.length);

    const filename = encodeURIComponent(`取名有据-${project.state.intake.surname}氏家族档案.pdf`);
    return new NextResponse(new Uint8Array(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="bundle.pdf"; filename*=UTF-8''${filename}`,
        "Cache-Control": "no-store"
      }
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
