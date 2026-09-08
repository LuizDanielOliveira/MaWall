import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { StudioPreviewApp } from './StudioPreviewApp';

createRoot(window.document.getElementById('root')!).render(<StrictMode><StudioPreviewApp /></StrictMode>);
