/**
 * Ordered roster of all available chibi characters.
 * Add new character keys here as more chibis are built and the chart scales automatically.
 */
export const STACK_ROSTER = ['neru', 'rin', 'len', 'teto', 'luka', 'miku'];

export const ROYAL_CROWN_THRESHOLD = 50;
export const ROYAL_CAPE_THRESHOLD = 100;

/**
 * Returns the royal milestone tier earned by a day's commit count:
 * - 'king'  (100+): Royal Gold Crown + King's Cape on top chibi
 * - 'crown' (50+) : Royal Gold Crown on top chibi
 * - 'none'  (<50) : Standard chibi
 */
export function getRoyalTier(count) {
  if (!count || count < ROYAL_CROWN_THRESHOLD) return 'none';
  if (count >= ROYAL_CAPE_THRESHOLD) return 'king';
  return 'crown';
}

/**
 * Converts a daily contribution count into a discrete stack height (0..maxStack)
 * using triangular thresholds: 1->1, 3->2, 6->3, 10->4, 15->5, 21->6, 28->7, ...
 * Deterministic across renders and naturally extensible as more characters are added.
 */
export function countToStackHeight(count, maxStack = STACK_ROSTER.length) {
  if (!count || count <= 0) return 0;
  // Invert k*(k+1)/2 <= count => k = floor((-1 + sqrt(1 + 8*count)) / 2)
  const level = Math.floor((-1 + Math.sqrt(1 + 8 * count)) / 2);
  return Math.min(maxStack, Math.max(1, level));
}

/**
 * Resolves a calendar day entry into a discrete stack height (0..maxStack).
 */
export function dayToStackHeight(day, maxStack = STACK_ROSTER.length) {
  if (!day) return 0;
  return countToStackHeight(day.count, maxStack);
}

const MONTH_SHORT_NAMES = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
];

function formatISODateUTC(dateObj) {
  const y = dateObj.getUTCFullYear();
  const m = String(dateObj.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Parses an ISO date string ("YYYY-MM-DD") into numeric parts and short month name.
 */
export function parseISODate(isoStr) {
  if (typeof isoStr !== 'string') return null;
  const parts = isoStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  const [year, month, day] = parts;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return {
    year,
    month,
    day,
    monthLabel: MONTH_SHORT_NAMES[month - 1]
  };
}

/**
 * Groups consecutive days belonging to the same (year, month) into labeled spans
 * so month headers align cleanly under their corresponding date columns.
 */
export function getMonthSpans(days) {
  const spans = [];
  for (let i = 0; i < days.length; i++) {
    const parsed = parseISODate(days[i]?.displayDate || days[i]?.date);
    if (!parsed) continue;
    const key = `${parsed.year}-${parsed.month}`;
    const prev = spans[spans.length - 1];
    if (prev && prev.key === key && prev.endIdx === i - 1) {
      prev.endIdx = i;
    } else {
      spans.push({
        key,
        label: parsed.monthLabel,
        year: parsed.year,
        startIdx: i,
        endIdx: i
      });
    }
  }
  return spans;
}

/**
 * Flattens calendar weeks and returns the most recent `numDays` daily entries,
 * annotating each with its stable absolute calendar index and resolved `displayDate`.
 */
export function getRecentDays(weeks, numDays = 14) {
  const flat = (Array.isArray(weeks) ? weeks.flat() : []).map((d, idx) => ({
    ...d,
    _dayIndex: idx
  }));

  let slice;
  if (flat.length >= numDays) {
    slice = flat.slice(flat.length - numDays);
  } else {
    const pad = Array.from({ length: numDays - flat.length }, (_, i) => ({
      count: 0,
      _dayIndex: -(numDays - flat.length - i)
    }));
    slice = [...pad, ...flat];
  }

  // Anchor fallback dates (for offline SVG-extracted JSON without `date`) to local today
  const now = new Date();
  const anchorUTC = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const len = slice.length;

  return slice.map((d, i) => {
    if (parseISODate(d.date)) {
      return { ...d, displayDate: d.date };
    }
    const offsetDays = len - 1 - i;
    const dt = new Date(anchorUTC - offsetDays * 86400000);
    return { ...d, displayDate: formatISODateUTC(dt) };
  });
}

function hashSeedString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministically shuffles STACK_ROSTER for a specific day so every column has a varied,
 * non-repetitive character order while staying stable across re-renders for the same calendar date.
 */
export function getShuffledRosterForDay(dayEntry, fallbackIndex = 0) {
  const key = dayEntry?.date
    ? `date:${dayEntry.date}`
    : `idx:${dayEntry?._dayIndex ?? fallbackIndex}:cnt:${dayEntry?.count ?? 0}`;
  const rand = mulberry32(hashSeedString(key));
  const shuffled = [...STACK_ROSTER];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

/**
 * Maps each slot in a tower to a character from a day's roster (shuffled by default for variety).
 *
 * - 'layered': Uses each distinct character in the day's shuffled roster from bottom to top.
 * - 'byLevel': Uses one character from the day's shuffled roster for the whole day's tower.
 */
export function pickCharacterForSlot(stackIndex, stackHeight, pattern = 'layered', dayRoster = STACK_ROSTER) {
  const roster = dayRoster && dayRoster.length > 0 ? dayRoster : STACK_ROSTER;
  if (pattern === 'byLevel') {
    return roster[Math.min(Math.max(0, stackHeight - 1), roster.length - 1)];
  }
  return roster[Math.min(Math.max(0, stackIndex), roster.length - 1)];
}

/**
 * Deterministic fallback sample dataset if contrib-data.json is unavailable.
 */
export function generateSampleWeeks(numWeeks = 53) {
  const weeks = [];
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let w = 0; w < numWeeks; w++) {
    const days = [];
    for (let d = 0; d < 7; d++) {
      const r = rand();
      let count = 0;
      if (r > 0.96) count = Math.floor(16 + rand() * 35);
      else if (r > 0.86) count = Math.floor(7 + rand() * 9);
      else if (r > 0.68) count = Math.floor(3 + rand() * 4);
      else if (r > 0.50) count = Math.floor(1 + rand() * 2);
      days.push({ count });
    }
    weeks.push(days);
  }
  return weeks;
}

/**
 * Loads contribution weeks from injected window data, /contrib-data.json, or fallback sample.
 */
export async function loadContributionWeeks() {
  if (typeof window !== 'undefined' && window.__CONTRIB_DATA__?.weeks) {
    return window.__CONTRIB_DATA__.weeks;
  }

  try {
    const res = await fetch('./contrib-data.json');
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.weeks) && data.weeks.length > 0) {
        return data.weeks;
      }
    }
  } catch {
    // Fall back to deterministic sample data when JSON is absent
  }

  return generateSampleWeeks(53);
}
