"use client";

import { useState } from "react";
import { speakChinese, speechSupported } from "@/lib/speech.js";

type ListenButtonProps = {
  /** 要朗读的文本，分享页传完整姓名 */
  text: string;
  label?: string;
};

/* 分享页试听按钮。
   分享页是服务端渲染的只读页，没有任何客户端交互，所以朗读必须单独抽成
   客户端组件；同时分享页没有 toast 容器，无中文语音时改用行内说明。 */
export function ListenButton({ text, label = "听一遍" }: ListenButtonProps) {
  const [failed, setFailed] = useState(false);
  const [playing, setPlaying] = useState(false);

  /* 点击即朗读；环境不支持或没有中文语音时把提示落在按钮下方 */
  function handleClick() {
    if (!speechSupported()) {
      setFailed(true);
      return;
    }
    setPlaying(true);
    speakChinese(text).then(function (ok: boolean) {
      setPlaying(false);
      setFailed(!ok);
    });
  }

  return (
    <span className="share-listen">
      <button
        type="button"
        className="btn sm ghost"
        onClick={handleClick}
        aria-label={`朗读「${text}」`}
      >
        <svg
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M11 5 6 9H2v6h4l5 4V5Z" />
          <path d="M15.5 8.5a5 5 0 0 1 0 7" />
          <path d="M18.5 5.5a9 9 0 0 1 0 13" />
        </svg>
        <span>{playing ? "朗读中" : label}</span>
      </button>
      {failed ? (
        <span className="share-listen-note">当前浏览器没有可用的中文语音，读音请以拼音标注为准</span>
      ) : null}
    </span>
  );
}
