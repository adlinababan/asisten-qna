// Deteksi sederhana jenis kalimat transkrip (Indonesia / Inggris):
//   'intro'    — pembuka tanpa isi, mis. "I have a question for you", "Izin bertanya, Bu"
//   'question' — berisi pertanyaan
//   'other'    — kalimat biasa

const QUESTION_CUES = [
  // Indonesia
  'apa', 'apakah', 'bagaimana', 'bagaimanakah', 'gimana', 'mengapa', 'kenapa', 'kapan', 'dimana', 'di mana',
  'siapa', 'berapa', 'manakah', 'yang mana', 'bisakah', 'bolehkah', 'dapatkah', 'mampukah', 'adakah', 'benarkah',
  'seberapa', 'sejauh mana', 'mohon dijelaskan', 'tolong dijelaskan', 'tolong jelaskan', 'bisa dijelaskan',
  'bisa diceritakan', 'mohon penjelasan', 'mau tanya', 'ingin bertanya', 'izin bertanya', 'ijin bertanya',
  'pertanyaan saya', 'pertanyaannya', 'saya bertanya', 'mau bertanya', 'boleh bertanya', 'bagaimana pendapat',
  'menurut bapak', 'menurut ibu', 'menurut anda',
  // English
  'what', 'how', 'why', 'when', 'where', 'who', 'which', 'whose', 'can you', 'could you', 'would you', 'will you',
  'do you', 'does', 'did you', 'is it', 'is there', 'are there', 'are you', 'have you', 'should we', 'should i',
  'explain', 'tell us', 'tell me', 'my question', 'i would like to ask', 'i want to ask', "i'd like to ask",
  'any thoughts', 'what do you think', 'in your opinion', 'your opinion',
];

// Pola kalimat pembuka. Kalimat dianggap "pembuka" bila sisa katanya (di luar pola) sangat sedikit.
const INTRO_PATTERNS = [
  // English
  /\b(?:i|we)(?: have|'ve got| got| do have)(?: a| one| two| some| a few| a quick| a short| a small| quick| short)?(?: quick| short| small| simple)? questions?\b/,
  /\b(?:can|may|could) i (?:ask|pose)(?: you| the speaker| the presenter)?(?: a| one| some)?(?: quick| short)? ?(?:questions?)?\b/,
  /\bi(?: would|'d) like to ask(?: you)?(?: a| one)?(?: quick)? ?(?:questions?)?\b/,
  /\bi (?:want|wanna) to ask(?: you)?(?: a)? ?(?:questions?)?\b/,
  /\bmy (?:first |second |next )?question (?:is|would be)\b/,
  /\b(?:a )?question for (?:you|the speaker|the presenter|both of you)\b/,
  // Indonesia
  /\b(?:saya|sy|kami)(?: juga)? (?:punya|ada|mau|ingin|izin|ijin|hendak)(?: mengajukan)?(?: satu| dua| sedikit| beberapa| sebuah)? (?:pertanyaan|bertanya|tanya)\b/,
  /\b(?:mohon izin|mohon ijin|izin|ijin|boleh|bolehkah|permisi)(?: saya)? (?:bertanya|tanya|mengajukan pertanyaan)\b/,
  /\bpertanyaan saya(?: adalah| yaitu| ini)?\b/,
];

const FILLER = new RegExp(
  '\\b(?:' +
    [
      'okay', 'ok', 'oke', 'so', 'well', 'yes', 'ya', 'yeah', 'nah', 'jadi', 'baik', 'hello', 'hi', 'halo', 'good', 'morning',
      'afternoon', 'evening', 'selamat', 'pagi', 'siang', 'sore', 'malam', 'sir', 'madam', "ma'am", 'maam', 'everyone',
      'semuanya', 'for', 'you', 'to', 'the', 'a', 'and', 'dan', 'please', 'silakan', 'ini', 'itu', 'thank', 'thanks',
      'very', 'much', 'terima', 'kasih', 'banyak', 'atas', 'presentation', 'presentasi', 'presentasinya', 'paparannya',
      'materinya', 'bapak', 'ibu', 'pak', 'bu', 'mas', 'mbak', 'prof', 'professor', 'dok', 'doktor', 'dr', 'kepada',
    ].join('|') +
    ')\\b',
  'g',
);

export function normalize(text) {
  return ' ' + String(text || '').toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, ' ').replace(/\s+/g, ' ').trim() + ' ';
}

const wordCount = (s) => s.trim().split(' ').filter(Boolean).length;

function introInfo(text) {
  let rest = normalize(text);
  let matched = false;
  for (const re of INTRO_PATTERNS) {
    const before = rest;
    rest = rest.replace(new RegExp(re.source, 'g'), ' ');
    if (rest !== before) matched = true;
  }
  return { matched, restWords: matched ? wordCount(rest.replace(FILLER, ' ')) : 0 };
}

/** true bila kalimat hanya berisi pembuka pertanyaan tanpa isi. */
export function isIntro(text) {
  const { matched, restWords } = introInfo(text);
  return matched && restWords <= 1;
}

/** true bila teks kemungkinan besar berisi pertanyaan. */
export function isQuestion(text) {
  const raw = String(text || '').trim();
  if (!raw || isIntro(raw)) return false;
  const norm = normalize(raw);
  const words = wordCount(norm);
  if (raw.includes('?')) return words >= 2;
  if (words < 4) return false;
  return QUESTION_CUES.some((cue) => norm.includes(' ' + cue + ' '));
}

/**
 * 'intro'       — pembuka tanpa isi ("I have a question for you") → tunggu kalimat berikutnya
 * 'intro-topic' — pembuka + topik tanpa kata tanya ("I have a question about your dataset") → tunggu, lalu jawab topiknya
 * 'question'    — pertanyaan
 * 'other'       — kalimat biasa
 */
export function classify(text) {
  const { matched, restWords } = introInfo(text);
  if (matched && restWords <= 1) return 'intro';
  if (isQuestion(text)) return 'question';
  return matched ? 'intro-topic' : 'other';
}
