import type { Plan, StateSummary, Violation } from '@acdc/sim';
import { PlanJsonSchema } from './schema';
import type { Persona } from './personas';

export interface RepairContext {
  parentLaneId: string;
  plan: Plan;
  violations: Violation[];
  score: number;
  attempt: 1 | 2;
}

export interface PromptInput {
  state: StateSummary;
  persona: Persona;
  incident?: string;
  repair?: RepairContext;
}

export function buildPrompt({ state, persona, incident, repair }: PromptInput) {
  const system = [
    'You are an emergency data-center decision-support agent. Propose actions only; a simulator and a human operator decide whether they are used.',
    persona.instructions,
    'Return one JSON object matching the supplied schema. Use only equipment IDs present in the state. The rationale must be exactly one sentence. Do not include markdown or explanations outside JSON.',
    'Actions are ordered and applied once at minute zero. power_cap percent is remaining power (0 shuts down compute); fan and coolant percent may reach 150. set_supply is limited to 10–35 °C. migrate_jobs to hall_A distributes load across all other racks. A failed chiller cannot be restarted.',
  ].join('\n');

  const repairText = repair ? [
    '',
    'REPAIR ROUND: the previous plan failed the 30-minute physics check. Preserve useful actions, but correct every listed violation. This is repair attempt ' + repair.attempt + '.',
    JSON.stringify(repair, null, 2),
  ] : [];

  const user = [
    incident ? `Incident: ${incident}` : 'Incident: cooling degradation requires an immediate rescue plan.',
    'Current compact simulator state:',
    JSON.stringify(state),
    'Required JSON schema:',
    JSON.stringify(PlanJsonSchema),
    ...repairText,
  ].join('\n\n');
  return { system, user };
}
