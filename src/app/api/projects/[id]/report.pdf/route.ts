import { NextResponse } from "next/server";
import { ApiError, handleRouteError } from "@/lib/http";
import { buildReportPdf } from "@/lib/pdf";
import { assertRateLimit } from "@/lib/rate-limit";
import { repository } from "@/lib/repositories";
import { getOwnerId } from "@/lib/session";
import { versionsComplete } from "@/lib/share";
import { assertPaidPlan } from "@/lib/tiers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/* 报告 PDF 下载：归属、档位、报告姓名与版本完整性全部在服务端校验；
   ?name= 指定要下载的独立报告，缺省时使用当前报告姓名 */
export async function GET(request: Request, context: RouteContext) {
  try {
    assertRateLimit(request, "report", { limit: 10 });
    const ownerId = await getOwnerId();
    const { id } = await context.params;

    const project = await repository.getProjectForOwner(ownerId, id);
    if (!project) throw new ApiError(404, "PROJECT_NOT_FOUND", "项目不存在或已过期");

    assertPaidPlan(project.plan, "下载报告");
    const requestedName = new URL(request.url).searchParams.get("name") || undefined;
    if (!requestedName && !project.state.reportName) {
      throw new ApiError(409, "REPORT_NAME_REQUIRED", "请先选择一个候选名字再下载报告");
    }
    if (!versionsComplete()) {
      throw new ApiError(409, "VERSIONS_INCOMPLETE", "版本信息不完整，暂不能下载报告");
    }

    const order = await repository.getLatestPaidOrder(project.id);
    const pdf = await buildReportPdf(project, order, requestedName);

    const filename = encodeURIComponent(`取名有据-${requestedName || project.state.reportName}.pdf`);
    return new NextResponse(new Uint8Array(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="report.pdf"; filename*=UTF-8''${filename}`,
        "Cache-Control": "no-store"
      }
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
