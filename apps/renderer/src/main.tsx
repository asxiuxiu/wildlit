import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import './styles/tokens.css';
import { App } from './App';
import { queryClient } from './lib/queryClient';
import './styles/analysis.css';
import './styles/discussion.css';
import './styles/workspace-controls.css';
import './styles/methods.css';
import './styles/settings.css';
import './styles/shell.css';

const container = document.getElementById('root');
if (!container) throw new Error('缺少 #root');

createRoot(container).render(
  <QueryClientProvider client={queryClient}>
    <App />
  </QueryClientProvider>,
);
