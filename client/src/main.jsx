import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/archivo/wdth.css';
// Later style sheets override earlier ones, so this order matters.
import './styles/base.css';
import './styles/shell.css';
import './styles/controls.css';
import './styles/panel.css';
import './styles/page.css';
import './styles/people.css';
import './styles/review.css';
import './styles/search.css';
import './styles/guide.css';
import './styles/landing.css';
import './styles/runs.css';
import './styles/people-columns.css';
import './styles/foot.css';
import './styles/medium-screens.css';
import './styles/small-screens.css';
import './styles/laptop.css';
import './styles/edge-cases.css';
import App from './App.jsx';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>
);
