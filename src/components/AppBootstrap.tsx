"use client";

import { useEffect } from "react";

/* 客户端挂载后再加载旧版视图脚本，确保 DOM 已存在且只执行一次 */
export default function AppBootstrap() {
  useEffect(() => {
    import("@/legacy/app.js").catch((error) => {
      console.error("[取名有据] 应用初始化失败", error);
    });
  }, []);

  return null;
}
