import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import { installLifecycleSave } from './ui/bridge';
import './ui/app.css';

installLifecycleSave();
createRoot(document.getElementById('root')!).render(<App />);

// オフライン用の Service Worker（本番ビルドのみ）
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('./sw.js').catch(() => { /* 登録できなくてもゲームは遊べる */ });
}
