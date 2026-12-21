import { z } from 'zod';

const id = z.string().trim().min(1).max(128);
const vec = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]);
const size = z.tuple([z.number().finite().positive(), z.number().finite().positive(), z.number().finite().positive()]);
const facing = z.enum(['+x', '-x', '+z', '-z']);

const rack = z.object({
  id, pos: vec, size: size.optional(), facing,
  kw: z.number().finite().nonnegative().max(10_000),
  utilization: z.number().finite().min(0).max(1).optional(),
  liquidFraction: z.number().finite().min(0).max(1).optional(),
  airflow: z.number().finite().nonnegative().max(1000).optional(),
  gpus: z.number().int().nonnegative().max(100_000).optional(),
  priority: z.enum(['critical', 'training', 'batch']).optional(),
  preset: id.optional(), cdu: id.optional(),
}).strict();

const airUnit = z.object({
  id, pos: vec, size, facing,
  airflow: z.number().finite().nonnegative().max(1000).optional(),
  capacityKw: z.number().finite().nonnegative().max(100_000).optional(),
  fanKw: z.number().finite().nonnegative().max(10_000).optional(),
  supplySetpointC: z.number().finite().min(10).max(35).optional(),
  fanPercent: z.number().finite().min(0).max(150).optional(),
}).strict();

export const LayoutSchema = z.object({
  name: z.string().max(200).optional(),
  room: z.object({
    width: z.number().finite().positive().max(200),
    height: z.number().finite().positive().max(50),
    depth: z.number().finite().positive().max(200),
  }).strict(),
  cellSize: z.number().finite().min(0.1).max(5).optional(),
  ambientC: z.number().finite().min(-50).max(80).optional(),
  outdoorTempC: z.number().finite().min(-80).max(80).optional(),
  racks: z.array(rack).min(1).max(128),
  airUnits: z.array(airUnit).max(64),
  vents: z.array(z.object({
    id, kind: z.enum(['supply', 'return']), pos: vec, size,
    airflow: z.number().finite().nonnegative().max(1000).optional(),
  }).strict()).max(256).optional(),
  containment: z.array(z.object({ pos: vec, size }).strict()).max(256).optional(),
  cduLoops: z.array(z.object({
    id,
    coolantMassKg: z.number().finite().positive().max(1_000_000).optional(),
    coolantSupplyC: z.number().finite().min(0).max(60).optional(),
    pumpPercent: z.number().finite().min(0).max(150).optional(),
    chillerIds: z.array(id).max(64).optional(),
  }).strict()).max(32).optional(),
  chillers: z.array(z.object({
    id, capacityKw: z.number().finite().positive().max(1_000_000).optional(),
    status: z.enum(['running', 'standby', 'failed']).optional(),
  }).strict()).max(64).optional(),
  economizer: z.object({
    enabled: z.boolean(),
    capacityKw: z.number().finite().nonnegative().max(1_000_000).optional(),
    thresholdC: z.number().finite().min(-50).max(50).optional(),
  }).strict().optional(),
  thresholds: z.object({
    recommendedMinC: z.number().finite(),
    recommendedMaxC: z.number().finite(),
    allowableMaxC: z.number().finite(),
    shutdownC: z.number().finite(),
    coolantMaxInletC: z.number().finite(),
    coolantShutdownC: z.number().finite(),
  }).strict().partial().optional(),
}).strict().superRefine((layout, ctx) => {
  const cell = layout.cellSize ?? 0.5;
  const cells = Math.ceil(layout.room.width / cell) * Math.ceil(layout.room.height / cell) * Math.ceil(layout.room.depth / cell);
  if (cells > 2_000_000) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['room'], message: 'grid exceeds 2,000,000 cells' });
  for (const [key, items] of [['racks', layout.racks], ['airUnits', layout.airUnits], ['chillers', layout.chillers ?? []], ['cduLoops', layout.cduLoops ?? []]] as const) {
    if (new Set(items.map((item) => item.id)).size !== items.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: 'IDs must be unique' });
    }
  }
});

export const RaceRequestSchema = z.object({
  layout: LayoutSchema,
  incident: z.string().trim().min(1).max(500).optional(),
  horizonMinutes: z.number().finite().min(0.1).max(30).default(30),
}).strict();

export const WeatherQuerySchema = z.object({
  lat: z.coerce.number().finite().min(-90).max(90),
  lon: z.coerce.number().finite().min(-180).max(180),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, 'invalid calendar date'),
}).strict();
