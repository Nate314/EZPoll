import { CreateQuestion } from './components/CreateQuestion.tsx';
import { Footer } from './components/Footer.tsx';
import { Home } from './components/Home.tsx';
import { Loading } from './components/Loading.tsx';
import { Question } from './components/Question.tsx';
import { usePath } from './router.ts';
import { useTheme } from './theme.ts';

function Screen() {
  const path = usePath().replace(/(.)\/+$/, '$1');
  switch (path) {
    case '/home': return <Home />;
    case '/createquestion': return <CreateQuestion />;
    case '/question': return <Question />;
    default: return <Loading key={path} path={path} />;
  }
}

export function App() {
  const { theme, toggleTheme } = useTheme();
  const toggleLabel = theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
  return (
    <div className="app">
      <header className="app-header">
        <span className="app-title">EZPoll</span>
        <button className="theme-toggle" type="button" onClick={toggleTheme} aria-label={toggleLabel} title={toggleLabel}>
          {theme === 'dark' ? '☀️' : '🌙'}
        </button>
      </header>
      <main className="router-view">
        <Screen />
        <br />
      </main>
      <Footer />
    </div>
  );
}
