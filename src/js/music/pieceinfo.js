/* The big picture of a piece, for its panel in Songs: the mood and key it is in, where that sits on the
   circle of fifths, where the key signature changes, and the chords of each section with their numerals.
   Chord symbols written in the score (the tunes, a MusicXML file with them) are used as they are; for the
   rest DaCapo names the chords from the notes (pack.js), and says so. */
import { Library } from './library.js';
import { guessMood, pc12 } from './moodtools.js';
import { CHORD_TONES, chordInfo, MOOD_BY, moodName } from './moods.js';
import { chordSymbols, parseChordSymbol } from './pack.js';

const SIG_SHARPS = ['F♯', 'C♯', 'G♯', 'D♯', 'A♯', 'E♯', 'B♯'];
const SIG_FLATS = ['B♭', 'E♭', 'A♭', 'D♭', 'G♭', 'C♭', 'F♭'];
// "2 sharps (F♯ C♯)", "no sharps or flats"
export function sigText(sig) {
  if (!sig) return 'no sharps or flats';
  const n = Math.abs(sig);
  const list = (sig > 0 ? SIG_SHARPS : SIG_FLATS).slice(0, n).join(' ');
  return `${n} ${sig > 0 ? 'sharp' : 'flat'}${n > 1 ? 's' : ''} (${list})`;
}
// the major key a signature belongs to (its pitch class), and its relative minor
export const majorOfSig = sig => pc12(sig * 7);
export const minorOfSig = sig => pc12(sig * 7 + 9);

// the mood and key of some notes: tagged on the piece, or heard from its notes
function moodOf(p, notes) {
  if (p && p.mood && MOOD_BY[p.mood]) return { mood: p.mood, pc: p.pc, heard: false };
  const g = guessMood(notes.map(n => ({ m: n.m, t: n.t, d: n.d })));
  return g ? { mood: g.mood, pc: g.pc, heard: true } : null;
}

export function pieceInfo(pid) {
  const p = Library.get(pid);
  if (!p) return null;
  const notes = Library.notes(pid).filter(n => n.d > 0);
  const bars = Library.bars(pid);
  const home = moodOf(p, notes);
  const keys = (p.keys && p.keys.length ? p.keys : [[0, 0]]).filter(
    (k, i, l) => i === 0 || k[1] !== l[i - 1][1],
  );
  const sig0 = keys[0][1];
  // the chords: written ones, else heard ones
  const written = p.syms && p.syms.length && p.showSyms !== false;
  const syms = written ? p.syms : chordSymbols(notes, bars, { sig: sig0 });
  const sections = Library.sections(pid);
  const keyAt = bar => Library.keyAt(pid, bar);
  // where the signature changes, the music is in another key there: which (heard from those bars)
  const changes = keys.slice(1).map(([bar, sig], i) => {
    const until = i + 2 < keys.length ? keys[i + 2][0] : bars.length - 1;
    const local = notes.filter(n => n.t >= bars[bar] - 1e-6 && n.t < bars[until] - 1e-6);
    const g = guessMood(local.map(n => ({ m: n.m, t: n.t, d: n.d })));
    // (only a major or minor key is named for a key change; anything else reads as the signature's major)
    const minor = g && ['natural', 'harmonic'].includes(g.mood) && g.pc === minorOfSig(sig);
    return {
      bar,
      sig,
      mood: minor ? g.mood : 'major',
      pc: minor ? minorOfSig(sig) : majorOfSig(sig),
    };
  });
  // the key in force at a bar: home, or the key change it falls in
  const keyFor = bar => {
    let k = home;
    changes.forEach(c => {
      if (c.bar <= bar) k = c.sig === sig0 ? home : c;
    });
    return k;
  };
  const chordsOf = (a, z) => {
    const t0 = bars[a];
    const t1 = bars[Math.min(z, bars.length - 1)];
    const k = keyFor(a);
    const list = syms
      .filter(([t], i, l) => t < t1 - 1e-6 && (t >= t0 - 1e-6 || (l[i + 1] || [Infinity])[0] > t0 + 1e-6))
      .map(([, text]) => {
        const c = parseChordSymbol(text);
        if (!c || !k || !CHORD_TONES[c.type]) return { name: text, num: '' };
        // (spelled from the key: B♭ in a passage in F, not A♯)
        const info = chordInfo(k.mood, k.pc, [pc12(c.pc - k.pc), c.type]);
        // (a chord outside the key keeps its sharp or flat in step with its numeral: D♯ for ♯IV)
        const clash =
          (/♯/.test(info.num) && /♭/.test(info.name)) || (/♭/.test(info.num) && /♯/.test(info.name));
        return { name: written || clash ? text : info.name, num: info.num };
      });
    return list.filter((c, i) => !i || c.name !== list[i - 1].name);
  };
  return {
    home,
    homeName: home ? moodName(home.mood, home.pc) : '',
    sig: sig0,
    changes: changes.map(c => ({ ...c, name: moodName(c.mood, c.pc) })),
    written: !!written,
    sections: sections.map(s => ({
      a: s.a,
      z: s.z,
      same: s.same,
      chords: chordsOf(s.a, s.z),
      sig: keyAt(s.a),
    })),
  };
}
