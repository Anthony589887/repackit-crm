export type ConfidenceLevel = 'high' | 'medium' | 'low';

export type ExtractionSource = 'url_structured' | 'text_mention' | 'fragment';

export interface ExtractionResult {
  value: string;
  confidence: ConfidenceLevel;
  source: ExtractionSource;
  raw_match: string;
}
