export type ChannelSize = 'micro' | 'mid' | 'large';

// Subscriber tiers for display/segmentation. Derived, not stored.
export function getChannelSize(subscribers: number): ChannelSize {
  if (subscribers < 10_000) return 'micro';
  if (subscribers < 50_000) return 'mid';
  return 'large';
}
