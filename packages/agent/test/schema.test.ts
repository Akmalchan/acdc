import { describe, expect, it } from 'vitest';
import { snapshot } from '@acdc/sim';
import { parsePlan, PlanValidationError, validatePlanForState } from '../src/schema';
import { testRoom } from './helpers';

const valid = {
  rationale: 'Restore cooling and reduce heat.',
  actions: [
    { type: 'migrate_jobs', from_racks: ['R1'], to: 'R2', kw: 5 },
    { type: 'power_cap', racks: ['R1', 'R2'], percent: 70 },
    { type: 'set_fan', unit: 'AHU1', percent: 150 },
    { type: 'set_supply', unit: 'AHU1', celsius: 16 },
    { type: 'economizer', on: false },
    { type: 'start_backup', chiller_id: 'CH1' },
    { type: 'shed', racks: ['R2'] },
    { type: 'coolant_flow', cdu: 'CDU1', percent: 120 },
  ],
};

describe('plan schema', () => {
  it('accepts every action and a fully fenced JSON response', () => {
    expect(parsePlan(`\`\`\`json\n${JSON.stringify(valid)}\n\`\`\``).actions).toHaveLength(8);
  });

  it.each([
    '{not json',
    JSON.stringify({ ...valid, extra: true }),
    JSON.stringify({ ...valid, actions: [{ type: 'set_fan', unit: 'AHU1', percent: 151 }] }),
    JSON.stringify({ ...valid, actions: [{ type: 'power_cap', racks: [], percent: 50 }] }),
    JSON.stringify({ ...valid, rationale: 'First sentence. Second sentence.' }),
  ])('rejects malformed or unsafe output: %s', (content) => {
    expect(() => parsePlan(content)).toThrow(PlanValidationError);
  });

  it('rejects unknown equipment and failed-chiller restarts before simulation', () => {
    const state = snapshot(testRoom());
    expect(() => validatePlanForState(parsePlan(JSON.stringify({
      rationale: 'Use missing equipment.',
      actions: [{ type: 'set_fan', unit: 'NOPE', percent: 100 }],
    })), state)).toThrow(/unknown air unit/);
    state.chillers[0].status = 'failed';
    expect(() => validatePlanForState(parsePlan(JSON.stringify({
      rationale: 'Restart a failed chiller.',
      actions: [{ type: 'start_backup', chiller_id: 'CH1' }],
    })), state)).toThrow(/failed chiller/);
    state.racks[0].priority = 'critical';
    expect(() => validatePlanForState(parsePlan(JSON.stringify({
      rationale: 'Shed a critical rack.',
      actions: [{ type: 'shed', racks: ['R1'] }],
    })), state)).toThrow(/critical rack/);
  });
});
