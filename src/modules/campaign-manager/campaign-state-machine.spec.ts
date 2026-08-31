import { canTransition, assertTransition, TERMINAL, isPublishedState } from './campaign-state-machine';
describe('campaign state machine', () => {
  it('transitions valides', () => {
    expect(canTransition('DRAFT', 'READY_FOR_REVIEW')).toBe(true);
    expect(canTransition('READY_FOR_REVIEW', 'APPROVED')).toBe(true);
    expect(canTransition('APPROVED', 'SCHEDULED')).toBe(true);
    expect(canTransition('DRY_RUN_READY', 'DRY_RUN_EXECUTED')).toBe(true);
  });
  it('transitions invalides', () => {
    expect(canTransition('DRAFT', 'APPROVED')).toBe(false);
    expect(canTransition('DRAFT', 'DRY_RUN_EXECUTED')).toBe(false);
    expect(() => assertTransition('DRAFT', 'COMPLETED')).toThrow();
  });
  it('états terminaux', () => {
    expect(TERMINAL).toContain('COMPLETED'); expect(TERMINAL).toContain('CANCELLED');
    expect(canTransition('CANCELLED', 'DRAFT')).toBe(false);
  });
  it('aucun état = publié', () => {
    expect(isPublishedState('DRY_RUN_EXECUTED')).toBe(false);
  });
});
