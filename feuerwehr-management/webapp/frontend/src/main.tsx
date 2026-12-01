import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClient, QueryClientProvider, MutationCache } from '@tanstack/react-query';
import App from './App';
import { ToastContainer, useToastStore } from './components/ui/Toast';
import { restoreSession, setSessionEndedHandler } from './api/client';
import './index.css';

const mutationCache = new MutationCache({
  onError: (error: unknown) => {
    const axiosErr = error as { response?: { data?: { error?: string } } };
    const message = axiosErr?.response?.data?.error
      || (error instanceof Error ? error.message : 'Ein Fehler ist aufgetreten');
    useToastStore.getState().addToast(message, 'error');
  },
});

const queryClient = new QueryClient({
  mutationCache,
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30 * 1000,
      refetchOnWindowFocus: false,
    },
  },
});

// On a shared PC the next user must not see the previous user's cached data
setSessionEndedHandler(() => queryClient.clear());

// Remove token/user data left in localStorage by older versions
localStorage.removeItem('accessToken');
localStorage.removeItem('fuerwehr-auth');

void restoreSession();

// Pages are loaded on demand. After an update an open tab still references the old chunk
// names, which no longer exist on the server: reload once to get the new version.
window.addEventListener('vite:preloadError', (event) => {
  const key = 'chunk-reload-at';
  let last = 0;
  try { last = Number(sessionStorage.getItem(key)) || 0; } catch { /* storage blocked */ }
  if (Date.now() - last < 10_000) return; // reload did not help, don't loop
  try { sessionStorage.setItem(key, String(Date.now())); } catch { /* storage blocked */ }
  event.preventDefault();
  window.location.reload();
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
      <ToastContainer />
    </QueryClientProvider>
  </React.StrictMode>
);
