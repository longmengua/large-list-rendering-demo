import { createRoot } from 'react-dom/client';
import App from './App';
import '../../../packages/shared/src/style.css';

// 此教學入口未啟用 StrictMode，避免開發模式的重複掛載干擾效能比較。
createRoot(document.getElementById('app')!).render(<App />);
