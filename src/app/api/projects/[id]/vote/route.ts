import { ApiError, handleRouteError, ok, publicBaseUrl } from "@/lib/http";
import { repository } from "@/lib/repositories";
import { getOwnerId } from "@/lib/session";
import { approvedNames } from "@/lib/share";
import { assertFamilyPlan } from "@/lib/tiers";
import { tallyVotes } from "@/lib/vote";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/* 至少两个候选才值得投票：只有一个名字时投票没有选择空间 */
const MIN_CANDIDATES = 2;

/* 家庭投票面板：返回分享链接与当前汇总结果。
   读取即复用同一个投票 token，家人手里的链接不会因为再次打开面板而失效。
   投票链接只携带候选姓名，不含出生信息、排盘与订单。 */
export async function GET(request: Request, context: RouteContext) {
  try {
    const ownerId = await getOwnerId();
    const { id } = await context.params;

    const project = await repository.getProjectForOwner(ownerId, id);
    if (!project) throw new ApiError(404, "PROJECT_NOT_FOUND", "项目不存在或已过期");

    assertFamilyPlan(project.plan, "家庭投票");

    const candidates = approvedNames(project);
    if (candidates.length < MIN_CANDIDATES) {
      throw new ApiError(
        409,
        "VOTE_CANDIDATES_INSUFFICIENT",
        `至少需要 ${MIN_CANDIDATES} 个通过盲评的名字才能发起家庭投票`
      );
    }

    const link = await repository.ensureVoteLink(project.id, candidates);
    const ballots = await repository.listVotes(link.token);
    const base = publicBaseUrl(request).replace(/\/$/, "");

    return ok({
      token: link.token,
      url: `${base}/v/${link.token}`,
      candidates,
      voters: ballots.map((ballot) => ballot.voter),
      voterCount: ballots.length,
      votes: tallyVotes(candidates, ballots)
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
