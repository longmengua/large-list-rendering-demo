import { createRoot } from 'react-dom/client';
import App from './App';
import '../../../packages/shared/src/style.css';
// Keep development-only StrictMode double mounting out of teaching benchmark.
createRoot(document.getElementById('app')!).render(<App />);
