import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";

const COOKIE_NAME = "qmyj_uid";
const OWNER_ID_PATTERN = /^[a-f0-9]{48}$/;

/* 匿名访客身份：httpOnly Cookie，只在服务端读写，用于绑定项目与订单 */
export async function getOwnerId(): Promise<string> {
  const store = await cookies();
  const existing = store.get(COOKIE_NAME)?.value;
  if (existing && OWNER_ID_PATTERN.test(existing)) {
    return existing;
  }

  const ownerId = randomBytes(24).toString("hex");
  store.set(COOKIE_NAME, ownerId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.COOKIE_SECURE === "true",
    path: "/",
    maxAge: 60 * 60 * 24 * 365
  });
  return ownerId;
}
