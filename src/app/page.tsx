import AppBootstrap from "@/components/AppBootstrap";

/* 页面外壳：桌面左侧固定流程栏 + 右侧内容栏，手机端由 CSS 退化为单列 */
export default function HomePage() {
  return (
    <div className="app" id="app">
      <div className="shell">
        <aside className="rail" id="rail" aria-label="流程与当前上下文"></aside>
        <div className="main-col">
          <header className="appbar" id="appbar"></header>
          <main className="view" id="view" aria-live="polite"></main>
        </div>
      </div>
      <div className="toast" id="toast" role="status"></div>
      <div className="overlay" id="overlay" hidden></div>
      <aside className="sheet" id="sheet" hidden aria-modal="true" role="dialog"></aside>
      <div className="modal-wrap" id="modalWrap" hidden>
        <div className="modal" id="modal" role="dialog" aria-modal="true"></div>
      </div>
      <AppBootstrap />
    </div>
  );
}
