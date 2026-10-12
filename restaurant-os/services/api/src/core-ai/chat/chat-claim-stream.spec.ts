import { ChatClaimStream } from './chat-claim-stream';
import {
  validateStructuredChatAnswer,
  type StructuredChatClaim,
} from './chat-claims';

const claim: StructuredChatClaim = {
  kind: 'fact',
  text: 'Foram 4 pedidos.',
  refs: ['sales:one'],
  figures: [
    {
      ref: 'sales:one',
      path: '/count',
      value: 4,
      display: '4',
      kind: 'count',
      unit: null,
    },
  ],
  entities: [],
  proposedFigures: [],
};
const evidence = new Map<string, unknown>([
  ['sales:one', { ref: 'sales:one', count: 4 }],
]);
const payload = (claims: readonly StructuredChatClaim[]) =>
  JSON.stringify({ claims, uncertaintyReasons: [], followUps: [], charts: [] });

function harness(guard = () => true) {
  const emitted: StructuredChatClaim[] = [];
  const parser = new ChatClaimStream({
    evidence,
    restoreRefs: (raw) => raw.replaceAll('source:0', 'sales:one'),
    guard,
    emit: (entry) => emitted.push(entry),
  });
  return { emitted, parser };
}

describe('incremental validated chat claims', () => {
  it('emits complete claims for every possible chunk boundary', () => {
    const raw = payload([claim, { ...claim, text: 'Há 4 pedidos.' }]);
    for (let split = 0; split <= raw.length; split += 1) {
      const h = harness();
      h.parser.push(raw.slice(0, split));
      h.parser.push(raw.slice(split));
      expect(h.emitted).toEqual(
        validateStructuredChatAnswer(raw, evidence).claims,
      );
    }
  });
  it('does not emit before a claim object closes, even one byte at a time', () => {
    const h = harness();
    const raw = payload([claim]);
    const close = raw.indexOf('}],"uncertaintyReasons"');
    for (const char of raw.slice(0, close)) h.parser.push(char);
    expect(h.emitted).toEqual([]);
    h.parser.push(raw.slice(close));
    expect(h.emitted).toEqual([claim]);
  });
  it('escaped quotes, unicode and braces inside text do not end a claim', () => {
    const prose = {
      ...claim,
      text: 'Vamos revisar "{a ideia}" e o café \\ juntos.',
      refs: [],
      figures: [],
    };
    const h = harness();
    for (const char of payload([prose])) h.parser.push(char);
    expect(h.emitted).toEqual([prose]);
  });
  it('restores provider source aliases before validation', () => {
    const h = harness();
    h.parser.push(payload([claim]).replaceAll('sales:one', 'source:0'));
    expect(h.emitted).toEqual([claim]);
  });
  it('never emits a claim that the validator or truth guard refuses', () => {
    const h = harness();
    h.parser.push(payload([{ ...claim, text: 'Foram 400 pedidos.' }, claim]));
    expect(h.emitted).toEqual([claim]);
    const denied = harness(() => false);
    denied.parser.push(payload([claim]));
    expect(denied.emitted).toEqual([]);
  });
  it('ignores claims arrays inside unrelated objects and text', () => {
    const h = harness();
    h.parser.push(
      JSON.stringify({
        nested: { claims: [claim] },
        note: '"claims":[{}]',
        claims: [claim],
      }),
    );
    expect(h.emitted).toEqual([claim]);
  });
  it('joins text across a fallback boundary without replaying earlier claims', () => {
    const h = harness();
    const raw = payload([claim]);
    const split = raw.indexOf('pedidos');
    h.parser.push(raw.slice(0, split));
    h.parser.push(raw.slice(split));
    expect(h.emitted).toEqual([claim]);
  });
  it('bounds incomplete malicious provider JSON', () => {
    const h = harness();
    h.parser.push(' '.repeat(512_001));
    h.parser.push(payload([claim]));
    expect(h.emitted).toEqual([]);
  });
});
