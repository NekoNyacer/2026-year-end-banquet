import { describe, expect, it } from 'vitest';
import { parseClientMsg } from '../src/schemas';

describe('parseClientMsg', () => {
  it('accepts valid messages', () => {
    expect(parseClientMsg('{"t":"hello","v":1,"role":"display"}').ok).toBe(true);
    expect(parseClientMsg('{"t":"hello","v":1,"role":"player","nickname":"小明","table":"12"}').ok).toBe(true);
    expect(parseClientMsg('{"t":"stop","reqId":"a","spinId":"s1","index":42}').ok).toBe(true);
    expect(parseClientMsg('{"t":"host","reqId":"a","cmd":{"op":"createRound","title":"R1","winnerLimit":3,"linesRequired":1}}').ok).toBe(true);
  });
  it('rejects invalid messages', () => {
    expect(parseClientMsg('nope').ok).toBe(false);
    expect(parseClientMsg('{"t":"hello","v":2,"role":"display"}').ok).toBe(false);
    expect(parseClientMsg('{"t":"stop","reqId":"a","spinId":"s1","index":-1}').ok).toBe(false);
    expect(parseClientMsg('{"t":"hello","v":1,"role":"player","token":"XYZ"}').ok).toBe(false);
    expect(parseClientMsg('{"t":"host","reqId":"a","cmd":{"op":"rm -rf"}}').ok).toBe(false);
  });
});
