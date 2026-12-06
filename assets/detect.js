// Deteksi sederhana apakah sebuah kalimat transkrip adalah pertanyaan (Indonesia / Inggris).

const QUESTION_CUES = [
  // Indonesia
  'apa', 'apakah', 'bagaimana', 'bagaimanakah', 'gimana', 'mengapa', 'kenapa', 'kapan', 'dimana', 'di mana',
  'siapa', 'berapa', 'manakah', 'yang mana', 'bisakah', 'bolehkah', 'dapatkah', 'mampukah', 'adakah', 'benarkah',
  'seberapa', 'sejauh mana', 'mohon dijelaskan', 'tolong dijelaskan', 'tolong jelaskan', 'bisa dijelaskan',
  'bisa diceritakan', 'mohon penjelasan', 'mau tanya', 'ingin bertanya', 'izin bertanya', 'ijin bertanya',
  'pertanyaan saya', 'pertanyaannya', 'saya bertanya', 'mau bertanya', 'boleh bertanya', 'bagaimana pendapat',
  // English
  'what', 'how', 'why', 'when', 'where', 'who', 'which', 'whose', 'can you', 'could you', 'would you', 'will you',
  'do you', 'does', 'did you', 'is it', 'is there', 'are there', 'are you', 'have you', 'should we', 'should i',
  'explain', 'tell us', 'tell me', 'my question', 'i would like to ask', 'i want to ask', 'i\'d like to ask',
  'any thoughts', 'what do you think',
];

export function normalize(text) {
  return ' ' + String(text || '').toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, ' ').replace(/\s+/g, ' ').trim() + ' ';
}

/** true bila teks kemungkinan besar berisi pertanyaan. */
export function isQuestion(text) {
  const raw = String(text || '').trim();
  if (!raw) return false;
  const norm = normalize(raw);
  const words = norm.trim().split(' ').filter(Boolean).length;
  if (raw.includes('?')) return words >= 2;
  if (words < 4) return false;
  return QUESTION_CUES.some((cue) => norm.includes(' ' + cue + ' '));
}
