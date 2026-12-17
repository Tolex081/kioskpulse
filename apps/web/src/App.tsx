// Routes the KioskPulse PWA. See router.ts for the URL map.
import { Link, TopBar } from './components/ui.tsx';
import { ConsolePage } from './pages/ConsolePage.tsx';
import { Home } from './pages/Home.tsx';
import { KioskScreen } from './pages/KioskScreen.tsx';
import { Onboard } from './pages/Onboard.tsx';
import { ReceiptPage } from './pages/ReceiptPage.tsx';
import { SessionPage } from './pages/SessionPage.tsx';
import { useRoute } from './router.ts';

export function App() {
  const route = useRoute();
  switch (route.name) {
    case 'home':
      return <Home />;
    case 'kiosk':
      return <KioskScreen kioskId={route.kioskId} />;
    case 'onboard':
      return <Onboard kioskId={route.kioskId} />;
    case 'session':
      return <SessionPage key={route.sessionId} sessionId={route.sessionId} />;
    case 'receipt':
      return <ReceiptPage key={route.sessionId} sessionId={route.sessionId} />;
    case 'console':
      return <ConsolePage />;
    case 'not_found':
      return (
        <>
          <TopBar title="Not found" />
          <main className="mx-auto max-w-2xl px-4 py-8">
            <h1 className="text-3xl font-extrabold">This page does not exist</h1>
            <p className="mt-2 text-lg">
              Nothing lives at <code className="font-mono">{route.path}</code>. <Link href="/">Go to the start</Link>.
            </p>
          </main>
        </>
      );
  }
}
