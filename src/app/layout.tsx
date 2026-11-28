import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "取名有据 · 姓名文化参考",
  description:
    "排盘、定调、筛字、组名、盲评、冰箱贴三日。输出姓名文化参考、音形义分析与候选集合，不提供命理预测。"
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#fcfcfa"
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
