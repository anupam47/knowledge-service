export interface SearchableDocument {
  documentId: string;

  sourceId: string;

  revision: number;

  sourceSystem: 'taans';

  entityType: 'product' | 'category';

  externalId: string;

  sourceRef: string;

  categoryId: string | null;

  normalizerVersion: 1;

  title: string;

  content: string;

  documentContentHash: string;
}
