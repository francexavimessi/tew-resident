/** Next runs this in the browser before the router starts, and so before any page. */
import { config } from 'zod';

import '@/lib/back-guard';

// Otherwise zod tries `new Function` to see whether it may. The Content-Security-Policy says no, and
// the browser reports that as a violation (lib/security-policy.ts).
config({ jitless: true });
