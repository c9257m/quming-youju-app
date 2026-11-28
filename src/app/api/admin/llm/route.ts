import { z } from "zod";
import { assertAdmin } from "@/lib/admin-auth";
import { handleRouteError, ok, readJson } from "@/lib/http";
import {
  LLM_DEFAULTS,
  loadLlmSettings,
  publicLlmSettings,
  saveLlmSettings
} from "@/lib/llm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const llmUpdateSchema = z.object({
  enabled: z.boolean().optional(),
  baseUrl: z.string().url("Base URL 需为合法地址").max(300).optional(),
  model: z.string().min(1, "模型名称不能为空").max(100).optional(),
  /* 留空表示不修改；显式清除走 clearApiKey */
  apiKey: z.string().max(400).optional(),
  clearApiKey: z.boolean().optional(),
  temperature: z.number().min(0).max(2).optional(),
  timeoutMs: z.number().int().min(3000).max(30000).optional(),
  maxTokens: z.number().int().min(256).max(4096).optional(),
  features: z
    .object({
      snapshotInsight: z.boolean().optional(),
      candidateInsight: z.boolean().optional(),
      reviewNote: z.boolean().optional(),
      reportNarrative: z.boolean().optional(),
      /* 荐字与方向此前漏在 schema 外，后台勾选后保存会被静默丢弃 */
      charRecommend: z.boolean().optional(),
      toneRecommend: z.boolean().optional(),
      nameCompose: z.boolean().optional(),
      /* 出生地经度查询开关 */
      cityLookup: z.boolean().optional()
    })
    .optional()
});

/* 读取大模型配置：只返回掩码密钥，完整 Key 不出服务端 */
export async function GET() {
  try {
    await assertAdmin();
    const settings = await loadLlmSettings();
    return ok({
      settings: publicLlmSettings(settings),
      defaults: {
        baseUrl: LLM_DEFAULTS.baseUrl,
        model: LLM_DEFAULTS.model,
        temperature: LLM_DEFAULTS.temperature,
        timeoutMs: LLM_DEFAULTS.timeoutMs,
        maxTokens: LLM_DEFAULTS.maxTokens
      }
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

/* 保存配置：字段全部可选，便于前端只提交改动项 */
export async function PUT(request: Request) {
  try {
    await assertAdmin();
    const body = llmUpdateSchema.parse(await readJson(request));

    const patch: Parameters<typeof saveLlmSettings>[0] = {};
    if (body.enabled !== undefined) patch.enabled = body.enabled;
    if (body.baseUrl !== undefined) patch.baseUrl = body.baseUrl;
    if (body.model !== undefined) patch.model = body.model;
    if (body.temperature !== undefined) patch.temperature = body.temperature;
    if (body.timeoutMs !== undefined) patch.timeoutMs = body.timeoutMs;
    if (body.maxTokens !== undefined) patch.maxTokens = body.maxTokens;
    if (body.features) patch.features = body.features;
    if (body.clearApiKey) patch.clearApiKey = true;
    else if (body.apiKey) patch.apiKey = body.apiKey;

    await saveLlmSettings(patch);
    /* 回显走运行期配置，环境变量兜底的 Key 也能正确显示 hasApiKey */
    const saved = await loadLlmSettings();
    return ok({ settings: publicLlmSettings(saved) });
  } catch (error) {
    return handleRouteError(error);
  }
}
