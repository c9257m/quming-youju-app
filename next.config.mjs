import { fileURLToPath } from "node:url";

/** @type {import('next').NextConfig} */
const nextConfig = {
  // 构建期绑定项目根目录：服务端读取 .alipay-sandbox.json 时不再依赖 cwd 或启动目录
  env: {
    QMYJ_PROJECT_ROOT: fileURLToPath(new URL(".", import.meta.url))
  },
  // 以 standalone 方式构建，便于用最小镜像部署到自有服务器
  output: "standalone",
  // 原生模块与 PDF 依赖交给 Node 直接 require：打包后 pdfkit 会丢失 AFM 字体度量文件的相对路径
  serverExternalPackages: ["better-sqlite3", "pdfkit"],
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" }
        ]
      }
    ];
  }
};

export default nextConfig;
