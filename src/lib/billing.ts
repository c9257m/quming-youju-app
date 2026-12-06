import { getDb } from "./db";

/* ==========================================================
   收费开关
   - 配置存在 app_settings 的 billing 键，由运营后台随时切换
   - 读取保持同步：档位判定（tiers.ts）是同步函数，无法在每个调用点改成 await
   - 关闭收费时统一按最高档位放行，用于演示、活动期或免费开放
   ========================================================== */

const SETTINGS_KEY = "billing";

export interface BillingSettings {
  enabled: boolean;
  updatedAt: string | null;
}

/* 默认开启收费：任何读取失败都按「收费中」处理，避免误把付费产品变成免费 */
const BILLING_DEFAULTS: BillingSettings = { enabled: true, updatedAt: null };

interface BillingRow {
  value: string;
  updated_at: string;
}

/* 读取收费开关；只认显式 false，脏数据或旧版本配置一律按开启处理 */
export function loadBillingSettings(): BillingSettings {
  try {
    const row = getDb()
      .prepare("SELECT value, updated_at FROM app_settings WHERE key = ?")
      .get(SETTINGS_KEY) as BillingRow | undefined;
    if (!row) return { ...BILLING_DEFAULTS };
    const parsed = JSON.parse(row.value) as { enabled?: boolean };
    return { enabled: parsed.enabled !== false, updatedAt: row.updated_at };
  } catch {
    return { ...BILLING_DEFAULTS };
  }
}

/* 后台切换收费：写入即生效，后续请求立即按新开关判定档位 */
export function saveBillingSettings(patch: { enabled: boolean }): BillingSettings {
  const now = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    .run(SETTINGS_KEY, JSON.stringify({ enabled: patch.enabled }), now);
  return { enabled: patch.enabled, updatedAt: now };
}

/* 收费是否开启：作为所有付费能力的总闸门 */
export function isBillingEnabled(): boolean {
  return loadBillingSettings().enabled;
}

/* 实际生效档位：关闭收费时视为家族协作版（最高档位），一次性解锁全部能力 */
export function effectivePlan(plan: string | null | undefined): string | null | undefined {
  return isBillingEnabled() ? plan : "family";
}
