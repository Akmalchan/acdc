import { z } from 'zod';
import type { Plan, StateSummary } from '@acdc/sim';

const id = z.string().trim().min(1).max(128);
const ids = z.array(id).min(1).max(256).superRefine((values, ctx) => {
  if (new Set(values).size !== values.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'IDs must be unique' });
  }
});
const finite = z.number().finite();

const action = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('migrate_jobs'),
    from_racks: ids,
    to: id,
    kw: finite.nonnegative().max(1_000_000),
  }).strict(),
  z.object({ type: z.literal('power_cap'), racks: ids, percent: finite.min(0).max(100) }).strict(),
  z.object({ type: z.literal('set_fan'), unit: id, percent: finite.min(0).max(150) }).strict(),
  z.object({ type: z.literal('set_supply'), unit: id, celsius: finite.min(10).max(35) }).strict(),
  z.object({ type: z.literal('economizer'), on: z.boolean() }).strict(),
  z.object({ type: z.literal('start_backup'), chiller_id: id }).strict(),
  z.object({ type: z.literal('shed'), racks: ids }).strict(),
  z.object({ type: z.literal('coolant_flow'), cdu: id, percent: finite.min(0).max(150) }).strict(),
]);

export const PlanSchema = z.object({
  rationale: z.string().trim().min(3).max(500).regex(/^[^.!?]+[.!?]$/, 'rationale must be one sentence'),
  actions: z.array(action).min(1).max(32),
}).strict();

export const PlanJsonSchema = z.toJSONSchema(PlanSchema, {
  target: 'draft-2020-12',
  io: 'input',
});

export class PlanValidationError extends Error {
  constructor(message: string, readonly issues?: string[]) {
    super(issues?.length ? `${message}: ${issues.join('; ')}` : message);
    this.name = 'PlanValidationError';
  }
}

/** Parse only a JSON document (optionally fenced); never salvage prose around it. */
export function parsePlan(content: string): Plan {
  const trimmed = content.trim();
  const fenced = /^```(?:json)?\s*\n([\s\S]*)\n```$/i.exec(trimmed);
  const source = fenced ? fenced[1] : trimmed;
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch (error) {
    throw new PlanValidationError(`Invalid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  const parsed = PlanSchema.safeParse(value);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => `${issue.path.join('.') || 'plan'}: ${issue.message}`);
    throw new PlanValidationError('Plan schema validation failed', issues);
  }
  return parsed.data as Plan;
}

/** Validate equipment references before the simulator sees a plan. */
export function validatePlanForState(plan: Plan, state: StateSummary): Plan {
  const parsed = PlanSchema.parse(plan) as Plan;
  const racks = new Set(state.racks.map((rack) => rack.id));
  const units = new Set(state.airUnits.map((unit) => unit.id));
  const chillers = new Set(state.chillers.map((chiller) => chiller.id));
  const cdus = new Set(state.loops.map((loop) => loop.id));
  const errors: string[] = [];
  const checkIds = (values: string[], valid: Set<string>, label: string) => {
    for (const value of values) if (!valid.has(value)) errors.push(`unknown ${label} "${value}"`);
  };

  parsed.actions.forEach((item, index) => {
    const at = `actions[${index}]`;
    switch (item.type) {
      case 'migrate_jobs': {
        checkIds(item.from_racks, racks, 'rack');
        if (item.to !== 'hall_A') checkIds([item.to], racks, 'destination rack');
        if (item.from_racks.includes(item.to)) errors.push(`${at}: destination cannot also be a source`);
        if (item.to === 'hall_A' && racks.size < 2) errors.push(`${at}: hall_A has no destination rack`);
        const available = item.from_racks.reduce((sum, rackId) =>
          sum + (state.racks.find((rack) => rack.id === rackId)?.ratedKw ?? 0), 0);
        if (item.kw > available) errors.push(`${at}: kw exceeds source rack capacity (${available} kW)`);
        break;
      }
      case 'power_cap':
        checkIds(item.racks, racks, 'rack');
        break;
      case 'shed':
        checkIds(item.racks, racks, 'rack');
        for (const rackId of item.racks) {
          if (state.racks.find((rack) => rack.id === rackId)?.priority === 'critical') {
            errors.push(`${at}: critical rack "${rackId}" cannot be shed`);
          }
        }
        break;
      case 'set_fan':
      case 'set_supply':
        checkIds([item.unit], units, 'air unit');
        break;
      case 'start_backup': {
        checkIds([item.chiller_id], chillers, 'chiller');
        const chiller = state.chillers.find((itemChiller) => itemChiller.id === item.chiller_id);
        if (chiller?.status === 'failed') errors.push(`${at}: failed chiller cannot be restarted`);
        break;
      }
      case 'coolant_flow':
        checkIds([item.cdu], cdus, 'CDU');
        break;
      case 'economizer':
        break;
    }
  });
  if (errors.length) throw new PlanValidationError('Plan references invalid equipment', errors);
  return parsed;
}
