import type { Metadata } from "next";
import "./admin.css";

export const metadata: Metadata = {
  title: "取名有据 · 运营后台",
  robots: { index: false, follow: false }
};

/* 后台独立布局：只加载后台样式，不初始化前台应用外壳 */
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
