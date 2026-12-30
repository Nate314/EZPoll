import { UserMenu } from '@nathangawith/users/react';
import { CreateQuestion } from './components/CreateQuestion.tsx';
import { Footer } from './components/Footer.tsx';
import { Home } from './components/Home.tsx';
import { Loading } from './components/Loading.tsx';
import { Question } from './components/Question.tsx';
import { usePath } from './router.ts';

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
  return (
    <div className="app">
      <header className="app-header">
        <span className="app-title">EZPoll</span>
        <UserMenu />
      </header>
      <main className="router-view">
        <Screen />
        <br />
      </main>
      <Footer />
    </div>
  );
}
