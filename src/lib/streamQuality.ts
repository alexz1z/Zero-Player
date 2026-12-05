export function normalizeStreamQuality(quality: string): string {
  const label = quality.trim().toLowerCase();
  if (label === '4k' || label === 'uhd' || label === '4k uhd') {
    return '2160p';
  }
  return /^\d+$/.test(label) ? `${label}p` : label;
}

export function isExcludedQuality(
  quality: string | undefined,
  excluded: readonly string[],
): boolean {
  if (!quality?.trim()) return false;
  const normalized = normalizeStreamQuality(quality);
  return excluded.some(value => normalizeStreamQuality(value) === normalized);
}

const QUALITY_1080_RE = /(?:^|[^0-9])1080(?:p|\b)(?!\s*(?:mb|gb|kb|tb))/i;
const QUALITY_720_RE = /(?:^|[^0-9])720(?:p|\b)(?!\s*(?:mb|gb|kb|tb))/i;
const FILE_SIZE_RE = /(\d+(?:\.\d+)?)\s*(tb|gb|mb|kb)\b/i;

function parseSizeInMb(text: string): number | null {
  const match = text.match(FILE_SIZE_RE);
  if (!match) return null;
  const value = parseFloat(match[1]);
  if (!Number.isFinite(value)) return null;
  const unit = match[2].toLowerCase();
  if (unit === 'tb') return value * 1024 * 1024;
  if (unit === 'gb') return value * 1024;
  if (unit === 'kb') return value / 1024;
  return value;
}

export function pickDefaultLink<T extends {title?: string; quality?: string}>(
  links: readonly T[],
): T {
  if (links.length <= 1) {
    return links[0];
  }

  const getCombinedText = (item: T) =>
    `${item.quality || ''} ${item.title || ''}`.trim();

  const matches1080 = links.filter(item =>
    QUALITY_1080_RE.test(getCombinedText(item)),
  );
  if (matches1080.length > 0) {
    let best = matches1080[0];
    let bestSize = parseSizeInMb(getCombinedText(best)) ?? Number.POSITIVE_INFINITY;
    for (let i = 1; i < matches1080.length; i++) {
      const candidate = matches1080[i];
      const size =
        parseSizeInMb(getCombinedText(candidate)) ?? Number.POSITIVE_INFINITY;
      if (size < bestSize) {
        best = candidate;
        bestSize = size;
      }
    }
    return best;
  }

  const matches720 = links.filter(item =>
    QUALITY_720_RE.test(getCombinedText(item)),
  );
  if (matches720.length > 0) {
    let best = matches720[0];
    let bestSize = parseSizeInMb(getCombinedText(best)) ?? -1;
    for (let i = 1; i < matches720.length; i++) {
      const candidate = matches720[i];
      const size = parseSizeInMb(getCombinedText(candidate)) ?? -1;
      if (size > bestSize) {
        best = candidate;
        bestSize = size;
      }
    }
    return best;
  }

  return links[0];
}
