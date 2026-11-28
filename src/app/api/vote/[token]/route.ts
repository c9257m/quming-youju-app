import { ApiError, handleRouteError, ok, readJson } from "@/lib/http";
import { assertRateLimit } from "@/lib/rate-limit";
import { repository } from "@/lib/repositories";
import { tallyVotes } from "@/lib/vote";
import { voteSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ token: string }>;
}

/* 公开投票提交：只认投票链接里的候选名单，不读取项目其它状态。
   同一昵称重复提交会覆盖旧票，因此刷新或改主意不会把票数叠加。 */
export async function POST(request: Request, context: RouteContext) {
  try {
    assertRateLimit(request, "vote", { limit: 20 });
    const { token } = await context.params;

    const link = await repository.getVoteLink(token);
    if (!link) throw new ApiError(404, "VOTE_LINK_NOT_FOUND", "投票链接不存在或已失效");

    const body = voteSchema.parse(await readJson(request));
    const allowed = new Set(link.candidates);
    const ranking = body.ranking.filter(
      (name, index) => allowed.has(name) && body.ranking.indexOf(name) === index
    );
    if (!ranking.length) {
      throw new ApiError(400, "VOTE_RANKING_INVALID", "所选名字不在本次投票的候选范围内");
    }

    await repository.upsertVote(token, body.voter.trim(), ranking);
    const ballots = await repository.listVotes(token);

    return ok({
      ok: true,
      voter: body.voter.trim(),
      voterCount: ballots.length,
      votes: tallyVotes(link.candidates, ballots)
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
