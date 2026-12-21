import { StrictMode, Suspense, lazy, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import Landing from './landing/Landing';

// The dashboard (three + solver) loads only when someone opens it.
const App = lazy(() => import('./App'));

const isApp = (hash: string) => hash.startsWith('#/app');

function Root() {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const onHash = () => {
      const next = window.location.hash;
      setHash((prev) => {
        if (isApp(prev) !== isApp(next)) window.scrollTo(0, 0);
        return next;
      });
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  if (isApp(hash)) {
    return (
      <Suspense fallback={null}>
        <App />
      </Suspense>
    );
  }
  return <Landing />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
