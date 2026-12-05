// Amount in words, Indian numbering (crore, lakh, thousand, hundred), e.g. "One lakh twenty-five thousand rupees only".

const ONES = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

const SCALES: [number, string][] = [
  [10_000_000, 'crore'],
  [100_000, 'lakh'],
  [1000, 'thousand'],
  [100, 'hundred'],
];

/** Whole number in words; above 99 crore the crore count is itself spelled out ("one hundred twenty crore"). */
function words(n: number): string {
  if (n < 20) return ONES[n] ?? '';
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : '');
  for (const [size, name] of SCALES) {
    if (n >= size) {
      const rest = n % size;
      return `${words(Math.floor(n / size))} ${name}${rest ? ` ${words(rest)}` : ''}`;
    }
  }
  return '';
}

export function amountInWords(paisa: number): string {
  const rupees = Math.floor(paisa / 100);
  const fraction = paisa % 100;
  const parts: string[] = [];
  if (rupees || !fraction) parts.push(`${words(rupees)} ${rupees === 1 ? 'rupee' : 'rupees'}`);
  if (fraction) parts.push(`${words(fraction)} paisa`);
  const text = `${parts.join(' and ')} only`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}
