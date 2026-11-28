import { engineData } from "@/lib/engine";
import { ok } from "@/lib/http";
import { repository } from "@/lib/repositories";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/* 健康检查：供容器探针与负载均衡使用，同时暴露字库版本与规模，便于确认正式字库已替换。
   存储不可用时必须返回 503：否则探针只看 HTTP 状态会把坏掉的数据库判为 healthy，
   而所有业务接口实际都在 500，故障被掩盖。 */
export async function GET() {
  const storage = await repository.status();
  return ok(
    {
      status: storage.ok ? "ok" : "degraded",
      time: new Date().toISOString(),
      version: process.env.APP_VERSION || "1.0.0",
      storage,
      charlib: {
        version: engineData.versions.charlib || engineData.versions.charLib || "—",
        chars: engineData.chars.length,
        surnames: engineData.surnames.length,
        combos: engineData.combos.length,
        surnameIdioms: engineData.surnameIdioms.length
      }
    },
    storage.ok ? 200 : 503
  );
}
