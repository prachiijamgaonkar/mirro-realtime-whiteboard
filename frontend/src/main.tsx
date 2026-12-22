import React from 'react';
import { createRoot } from 'react-dom/client';
import CssBaseline from '@mui/material/CssBaseline';
import { ThemeProvider } from '@mui/material/styles';
import { getToken } from './api';
import { useHash } from './router';
import { theme } from './theme';
import { UiHost, ErrorBoundary } from './ui';
import { AuthPage } from './pages/AuthPage';
import { HomePage } from './pages/home/HomePage';
import { JoinPage } from './pages/JoinPage';
import { ResetPage, VerifyPage } from './pages/EmailLinkPages';
import { BoardPage } from './pages/board/BoardPage';
import './styles.css';

function App() {
  const hash = useHash();
  // emailed links work whether or not this browser is signed in
  const link = hash.match(/^#\/(reset|verify)\/([0-9a-f]+)$/);
  if (link) return link[1] === 'reset' ? <ResetPage token={link[2]} /> : <VerifyPage token={link[2]} />;
  if (!getToken()) {
    if (hash.startsWith('#/join/') || hash.startsWith('#/b/')) sessionStorage.setItem('after-login', hash);
    return <AuthPage />;
  }
  const j = hash.match(/^#\/join\/(.+)/); if (j) return <JoinPage token={j[1]} />;
  const b = hash.match(/^#\/b\/([0-9a-f-]{36})/); if (b) return <BoardPage key={b[1]} id={b[1]} />;
  return <HomePage />;
}

createRoot(document.getElementById('root')!).render(
  <ThemeProvider theme={theme}><CssBaseline /><ErrorBoundary><App /><UiHost /></ErrorBoundary></ThemeProvider>,
);
