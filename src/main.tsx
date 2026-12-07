import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

if (import.meta.env.DEV && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  try {
    navigator.serviceWorker
      .getRegistrations()
      .then((registrations) => {
        for (const registration of registrations) {
          const url = registration.active?.scriptURL || registration.installing?.scriptURL || registration.waiting?.scriptURL || '';
          if (url.includes('dev-sw.js')) {
            registration.unregister().catch(() => {});
          }
        }
      })
      .catch(() => {});
  } catch {
    // Ignore unsupported iframe service worker environments
  }
}

createRoot(document.getElementById('root')!).render(<App />);
