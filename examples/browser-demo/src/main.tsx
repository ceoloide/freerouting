import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createGlobalStyle } from 'styled-components';
import App from './App';
import { theme } from './theme/theme';

const GlobalStyle = createGlobalStyle`
  body {
    margin: 0;
    background: ${theme.colors.background};
  }
`;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <GlobalStyle />
    <App />
  </StrictMode>
);
