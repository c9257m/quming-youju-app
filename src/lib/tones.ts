/* ==========================================================
   起名方向的统一解析层
   - AI 推荐方向与本地六种气质原型共用 NameTone 结构
   - 路由与 dto 只通过这里解析 toneId，避免到处判断来源
   ========================================================== */
import { engineData } from "./engine";
import type { NameTone, ProjectState } from "./types";

/* 本地气质原型转成展示结构：AI 关闭、调用失败或读档缺失时作为兜底列表 */
export function localToneList(): NameTone[] {
  return engineData.tones.map((tone: any) => ({
    id: tone.id,
    name: tone.name,
    desc: tone.desc,
    tags: (tone.tags || []).slice(),
    avoid: (tone.avoid || []).slice(),
    promLimit: tone.promLimit,
    charPref: tone.charPref,
    structurePref: tone.structurePref,
    pingzePref: tone.pingzePref,
    /* 本地原型没有示例字与推荐理由，界面用标签行代替 */
    examples: [],
    why: "",
    ai: false
  }));
}

/* 解析当前选中的方向：AI 方向优先，未命中回退本地原型；toneId 为空返回 null */
export function resolveTone(
  state: ProjectState,
  toneId: string | null | undefined
): NameTone | null {
  if (!toneId) return null;
  const aiHit = (state.aiTones?.list || []).find((item) => item.id === toneId);
  if (aiHit) return aiHit;

  const tone = engineData.toneMap[toneId];
  if (!tone) return null;
  return {
    id: tone.id,
    name: tone.name,
    desc: tone.desc,
    tags: (tone.tags || []).slice(),
    avoid: (tone.avoid || []).slice(),
    promLimit: tone.promLimit,
    charPref: tone.charPref,
    structurePref: tone.structurePref,
    pingzePref: tone.pingzePref,
    examples: [],
    why: "",
    ai: false
  };
}
