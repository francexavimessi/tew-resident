import type { Thing, WithContext } from 'schema-dts';

import { serializeJsonLd } from '@/lib/seo/jsonld';

export interface JsonLdProps {
  data: WithContext<Thing>;
}

/**
 * Structured data for search engines (AC-36), in the server HTML so crawlers that do not run
 * JavaScript read it too. The JSON is escaped by serializeJsonLd, so the inner HTML is safe.
 */
export function JsonLd({ data }: JsonLdProps) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }}
    />
  );
}
