import path from 'node:path';

import react from '@vitejs/plugin-react';
import { defineProject } from 'vitest/config';

// Component tests render with Testing Library in jsdom. Server-only tests (route handlers,
// next.config) also run here: jsdom leaves Node's fetch, Request and Response in place.
export default defineProject({
  plugins: [react()],
  resolve: {
    alias: { '@': path.join(import.meta.dirname, 'src') },
  },
  test: {
    name: 'web',
    include: ['src/**/*.test.{ts,tsx}', '*.test.ts'],
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.tsx'],
  },
});
