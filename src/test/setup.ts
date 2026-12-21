import '@testing-library/jest-dom/vitest';
import { configure } from '@testing-library/react';

// Give React.lazy workspaces enough headroom for first-time Vite/Babel transform
// on battery power or slower CI runners while keeping testTimeout bounded at 15s.
configure({ asyncUtilTimeout: 5000 });
