import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import { startAuthListener } from './store/auth';
import { startQueueSync } from './store/queue';
import './index.css';

startAuthListener();
startQueueSync();
registerSW({ immediate: true });

const root = document.getElementById('root');
if (!root) throw new Error('#root غير موجود');

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
