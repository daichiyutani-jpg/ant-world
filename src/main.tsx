import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import { installLifecycleSave, useStore } from './ui/bridge';
import './ui/app.css';

installLifecycleSave();
createRoot(document.getElementById('root')!).render(<App />);

// オフライン用の Service Worker（本番ビルドのみ）
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('./sw.js').catch(() => { /* 登録できなくてもゲームは遊べる */ });
  // 新しい版に切り替わった：タイトル画面にいる時だけ読み込み直す（遊んでいる途中は次に開いた時）
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && useStore.getState().screen === 'title' && !useStore.getState().ready) location.reload(); });
}
