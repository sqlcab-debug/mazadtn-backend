import { classifyPhase } from './auction-phase';
const H=3600000, D=86400000;
describe('auction phase', () => {
  it('ended', () => expect(classifyPhase(1000, true)).toBe('ENDED'));
  it('unknown', () => expect(classifyPhase(null, false)).toBe('UNKNOWN'));
  it('final push (<6h)', () => expect(classifyPhase(3*H, false)).toBe('FINAL_PUSH'));
  it('urgency (<3j)', () => expect(classifyPhase(2*D, false)).toBe('URGENCY'));
  it('acceleration (<7j)', () => expect(classifyPhase(5*D, false)).toBe('ACCELERATION'));
  it('discovery (>7j)', () => expect(classifyPhase(14*D, false)).toBe('DISCOVERY'));
  it('started not ended -> urgency', () => expect(classifyPhase(-1000, false)).toBe('URGENCY'));
});
