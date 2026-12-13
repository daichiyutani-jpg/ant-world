import { useStore } from './bridge';
import { Title } from './Title';
import { NewGame } from './NewGame';
import { Game } from './Game';

export function App() {
  const screen = useStore((s) => s.screen);
  const toasts = useStore((s) => s.toasts);
  return (
    <>
      {screen === 'title' && <Title />}
      {screen === 'newgame' && <NewGame />}
      {screen === 'game' && <Game />}
      {screen !== 'game' && toasts.length > 0 && <div className="toasts">{toasts.map((t) => <div key={t.id} className={'toast ' + t.kind}>{t.text}</div>)}</div>}
    </>
  );
}
