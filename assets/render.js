// Menampilkan jawaban AI (markdown ringan) sebagai HTML yang aman.

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function inline(s) {
  let h = escapeHtml(s.replace(/^#+\s*/, ''));
  h = h.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  h = h.replace(/\[(di luar dokumen|outside (?:the )?documents?)\]/gi, (m) => `<span class="tag-out">${m}</span>`);
  return h;
}

export function renderAnswer(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  let html = '';
  let inList = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      if (inList) {
        html += '</ul>';
        inList = false;
      }
      continue;
    }
    const m = line.match(/^(?:[-•*]|\d+[.)])\s+(.*)$/);
    if (m) {
      if (!inList) {
        html += '<ul>';
        inList = true;
      }
      html += `<li>${inline(m[1])}</li>`;
      continue;
    }
    if (inList) {
      html += '</ul>';
      inList = false;
    }
    if (/^\((saya (tangkap|menangkap)|i (understand|take) (the|your) question)/i.test(line)) {
      html += `<p class="caught">${inline(line)}</p>`;
    } else if (line.startsWith('↔')) {
      html += `<p class="bilingual">${inline(line)}</p>`;
    } else if (line.startsWith('⚠️')) {
      html += `<p class="warn">${inline(line)}</p>`;
    } else {
      html += `<p>${inline(line)}</p>`;
    }
  }
  if (inList) html += '</ul>';
  return html;
}
