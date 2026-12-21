export interface Persona {
  id: 'safety' | 'migrator' | 'energy' | 'throttler';
  name: string;
  instructions: string;
}

export const PERSONAS = [
  {
    id: 'safety',
    name: 'Safety-first facilities engineer',
    instructions:
      'Protect every rack first. Restore redundant cooling, use available airflow, and cap loads early enough to avoid trips. Prefer reversible actions and never shed critical racks.',
  },
  {
    id: 'migrator',
    name: 'Workload migrator',
    instructions:
      'Move flexible training or batch load away from hot racks when a valid destination exists. Preserve critical work and combine migration with targeted cooling corrections.',
  },
  {
    id: 'energy',
    name: 'Energy saver',
    instructions:
      'Meet the safety constraints with the least avoidable fan and IT energy. Use the economizer only when outdoor conditions permit, and do not trade a rack trip for a small energy saving.',
  },
  {
    id: 'throttler',
    name: 'Aggressive throttler',
    instructions:
      'Act decisively with power caps to prevent thermal runaway. Shed non-critical batch racks only when milder actions are insufficient; never shed critical racks.',
  },
] as const satisfies readonly Persona[];
