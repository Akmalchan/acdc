// @acdc/sim — thermal solver public API (PLAN §2.8).
export * from './constants';
export * from './types';
export {
  createRoom,
  cloneRoom,
  cellIndex,
  cellCenter,
  boxToCells,
  defaultRackAirflow,
} from './room';
export { recomputeFlow, buildStencil } from './airflow';
export { step } from './solver';
export { applyAction, applyPlan } from './actions';
export { snapshot } from './snapshot';
export { fastForward } from './fastForward';
export { score, scoreOf, SCORE_WEIGHTS } from './score';
