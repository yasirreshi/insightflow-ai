/**
 * Best-effort parse of an incomplete JSON document, for showing a reply while it streams.
 *
 * `{"task":"quick","sections":{"summary_thirty_second":"The article arg` parses to
 * `{ task: 'quick', sections: { summary_thirty_second: 'The article arg' } }`: open strings,
 * arrays and objects are closed where the text ends. Never used for validation, which always
 * runs on the complete reply with JSON.parse.
 */
export function parsePartialJson(text: string): unknown {
  let i = 0;
  const n = text.length;
  let ended = false;

  const ws = () => {
    while (i < n && (text[i] === ' ' || text[i] === '\n' || text[i] === '\r' || text[i] === '\t')) i++;
    if (i >= n) ended = true;
  };

  const ESC: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };

  function str(): string {
    i++; // opening quote
    let out = '';
    while (i < n) {
      const c = text[i]!;
      if (c === '"') {
        i++;
        return out;
      }
      if (c === '\\') {
        const e = text[i + 1];
        if (e === undefined) break;
        if (e === 'u') {
          const hex = text.slice(i + 2, i + 6);
          if (hex.length < 4) break;
          out += String.fromCharCode(parseInt(hex, 16));
          i += 6;
          continue;
        }
        out += ESC[e] ?? e;
        i += 2;
        continue;
      }
      out += c;
      i++;
    }
    ended = true;
    return out;
  }

  function literal(): unknown {
    const m = /^(?:-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/.exec(text.slice(i));
    if (!m || i + m[0].length >= n) {
      // A number or keyword that may still be growing: leave it out until it is complete.
      ended = true;
      i = n;
      return undefined;
    }
    i += m[0].length;
    return JSON.parse(m[0]);
  }

  function arr(): unknown[] {
    i++;
    const out: unknown[] = [];
    for (;;) {
      ws();
      if (ended) return out;
      if (text[i] === ']') {
        i++;
        return out;
      }
      const v = val();
      if (v !== undefined) out.push(v);
      if (ended) return out;
      ws();
      if (ended) return out;
      if (text[i] === ',') i++;
      else if (text[i] !== ']') return out; // malformed: stop here
    }
  }

  function obj(): Record<string, unknown> {
    i++;
    const out: Record<string, unknown> = {};
    for (;;) {
      ws();
      if (ended) return out;
      if (text[i] === '}') {
        i++;
        return out;
      }
      if (text[i] !== '"') return out;
      const key = str();
      if (ended) return out;
      ws();
      if (ended || text[i] !== ':') return out;
      i++;
      const v = val();
      if (v !== undefined) out[key] = v;
      if (ended) return out;
      ws();
      if (ended) return out;
      if (text[i] === ',') i++;
      else if (text[i] !== '}') return out;
    }
  }

  function val(): unknown {
    ws();
    if (ended) return undefined;
    const c = text[i];
    if (c === '{') return obj();
    if (c === '[') return arr();
    if (c === '"') return str();
    return literal();
  }

  return val();
}
