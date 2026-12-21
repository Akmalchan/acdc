import deepseekLogo from '../assets/models/deepseek-color.svg';
import kimiLogo from '../assets/models/kimi-color.svg';
import zhipuLogo from '../assets/models/zhipu-color.svg';
import minimaxLogo from '../assets/models/minimax-color.svg';
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { Action } from '@acdc/sim';
import type { LaneView, RaceSource, WinnerData } from '../lib/raceContract';
import { formatAction } from '../lib/layout';

interface RacePanelProps {
  view: 'rescue' | 'models';
  lanes: LaneView[];
  winner: WinnerData | null;
  racing: boolean;
  approved: boolean;
  source: RaceSource;
  onApprove: () => void;
  /** Rendered in the Rescue view before any race has started (trip / replay action). */
  idle?: ReactNode;
  /** Rendered under the race once it has started (reset action). */
  footer?: ReactNode;
  onShowModels?: () => void;
}

function modelMark(model: string): string {
  const words = model.split(/[ /_-]+/).filter(Boolean);
  return words.map((word) => word[0]).join('').slice(0, 2).toUpperCase();
}

function formatCost(cost: number | null | undefined): string {
  if (cost === null) return 'cost n/a';
  if (cost === undefined) return '';
  return `$${cost < 0.01 ? cost.toFixed(5) : cost.toFixed(4)}`;
}


type Vendor = 'deepseek' | 'kimi' | 'glm' | 'minimax' | 'other';

function vendorOf(model: string): Vendor {
  const m = model.toLowerCase();
  if (m.includes('deepseek')) return 'deepseek';
  if (m.includes('kimi') || m.includes('moonshot')) return 'kimi';
  if (m.includes('glm') || m.includes('zhipu') || m.includes('z.ai')) return 'glm';
  if (m.includes('minimax')) return 'minimax';
  return 'other';
}

const VENDOR_LOGO: Record<Exclude<Vendor, 'other'>, string> = {
  deepseek: deepseekLogo,
  kimi: kimiLogo,
  glm: zhipuLogo,
  minimax: minimaxLogo,
};

/** Official vendor logo (LobeHub icons, MIT) on a small white tile. */
function ModelBadge({ model }: { model: string }) {
  const vendor = vendorOf(model);
  return (
    <span className={`model-badge v-${vendor}`} aria-hidden="true">
      {vendor === 'other' ? <b>{modelMark(model)}</b> : <img src={VENDOR_LOGO[vendor]} alt="" draggable={false} />}
    </span>
  );
}

/** Plan actions stay folded until the operator asks to see them. */
function PlanActions({ actions }: { actions: Action[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`plan-fold ${open ? 'open' : ''}`}>
      <button type="button" className="plan-toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span>{open ? 'Hide plan' : 'See the plan'}</span>
        <em>{actions.length} step{actions.length === 1 ? '' : 's'}</em>
        <i aria-hidden />
      </button>
      {open && (
        <div className={`action-scroll ${actions.length > 5 ? 'has-more' : ''}`}>
          <ol className="action-list">
            {actions.map((action, index) => <li key={index}><ActionIcon type={action.type} /><span>{formatAction(action)}</span></li>)}
          </ol>
        </div>
      )}
    </div>
  );
}

const ACTION_ICONS: Record<string, string> = {
  start_backup: 'M10 3v14M4 6.5l12 7M16 6.5l-12 7',
  set_fan: 'M10 10m-1.6 0a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0-3.2 0M10 8.4C9 5.5 10 3 12.5 3.6c1.8.5.3 3.6-2.5 4.8M11.6 10.4c3 .3 5 2 3.9 4.2-.8 1.6-3.6-.4-4.4-3.3M8.6 11c-2 2.3-4.6 2.9-5.4.6-.6-1.8 2.8-2.4 5.4-.6',
  set_supply: 'M8.5 3.5a1.5 1.5 0 0 1 3 0v7.2a3.2 3.2 0 1 1-3 0z',
  power_cap: 'M11 2.5 5 11h4.5l-1 6.5 6-8.5H10z',
  migrate_jobs: 'M3.5 7.5h11l-3-3M16.5 12.5h-11l3 3',
  shed: 'M10 3v6M6 5.5a6 6 0 1 0 8 0',
  coolant_flow: 'M10 3s5 5.6 5 9a5 5 0 0 1-10 0c0-3.4 5-9 5-9z',
  economizer: 'M3 8h9a2.5 2.5 0 1 0-2.5-2.5M3 12.5h11.5a2.5 2.5 0 1 1-2.5 2.5',
};

function ActionIcon({ type }: { type: string }) {
  return (
    <span className={`action-icon a-${type}`} aria-hidden="true">
      <svg viewBox="0 0 20 20"><path d={ACTION_ICONS[type] ?? 'M5 10h10'} /></svg>
    </span>
  );
}

function formatScore(score: number): string {
  return score >= 10000 ? `${(score / 1000).toFixed(1)}k` : score.toFixed(0);
}

export function RacePanel({ view, lanes, winner, racing, approved, source, onApprove, idle, footer, onShowModels }: RacePanelProps) {
  const [showAll, setShowAll] = useState(false);
  const scored = lanes.filter((lane) => lane.status === 'scored').length;
  const failed = lanes.filter((lane) => lane.status === 'failed').length;
  const total = Math.max(16, lanes.length);
  const elapsedS = Math.max(0, ...lanes.map((lane) => lane.latencyMs ?? 0)) / 1000;
  const badge = source === 'live' ? 'Live' : source === 'mock' ? 'Mock stream' : 'Connecting';
  const sourceBadge = <span className={`race-source ${source}`} data-source={source}><i />{badge}</span>;

  if (view === 'models') {
    const ranked = [...lanes].sort((a, b) => {
      const sa = a.score ?? Number.POSITIVE_INFINITY;
      const sb = b.score ?? Number.POSITIVE_INFINITY;
      return sa - sb || a.laneId.localeCompare(b.laneId);
    });
    const visible = showAll ? ranked : ranked.slice(0, 8);
    return (
      <div className="tab-body">
        <div className="tab-head">
          <div><h2>Model leaderboard</h2><p>Each plan is replayed in the solver. Lower score wins.</p></div>
          {sourceBadge}
        </div>
        {lanes.length === 0 ? (
          <div className="tab-empty"><p>No race yet</p><small>Trip a chiller to see {total} AI rescue plans ranked here.</small></div>
        ) : (
          <>
            <ol className="leaderboard" aria-label="Rescue race lanes">
              {visible.map((lane, index) => {
                const isWinner = winner?.laneId === lane.laneId;
                const model = lane.modelId ?? lane.model;
                const cost = formatCost(lane.usage?.costUsd);
                return (
                  <li
                    key={lane.laneId}
                    className={`lane ${isWinner ? 'winner' : ''} ${lane.status === 'failed' ? 'failed' : ''}`}
                    title={[model, lane.persona, lane.error, lane.plan?.rationale, cost].filter(Boolean).join('\n')}
                    aria-label={`${model}, ${lane.persona}, ${lane.status}${lane.score !== undefined ? `, score ${lane.score.toFixed(1)}` : ''}${cost ? `, cost ${cost}` : ''}`}
                  >
                    <span className="lane-index">{lane.score !== undefined ? index + 1 : '–'}</span>
                    <ModelBadge model={lane.model} />
                    <div className="lane-title"><strong>{model}</strong><span>{lane.persona}{lane.round === 2 ? ' · repair' : ''}</span></div>
                    <div className="lane-result">
                      {lane.score !== undefined ? <strong>{formatScore(lane.score)}</strong> : lane.status === 'failed' ? <strong className="lane-failed">Fail</strong> : <span className="lane-pulse" />}
                      <small>{lane.latencyMs !== undefined ? `${(lane.latencyMs / 1000).toFixed(1)} s` : 'racing'}</small>
                    </div>
                    {lane.outcome ? <b className={`pill ${lane.outcome.safe ? 'ok' : 'bad'}`}>{lane.outcome.safe ? 'Safe' : 'Unsafe'}</b> : <b className="pill">—</b>}
                  </li>
                );
              })}
            </ol>
            {ranked.length > 8 && <button className="btn btn-ghost btn-block" onClick={() => setShowAll(!showAll)}>{showAll ? 'Show top 8' : `Show all ${ranked.length}`}</button>}
          </>
        )}
      </div>
    );
  }

  const started = lanes.length > 0 || racing || Boolean(winner);
  return (
    <div className="tab-body rescue">
      {!started && idle}
      {started && (
        <section className="race-status">
          <div className="race-progress">
            <span><b>{scored}</b> / {total} plans tested{elapsedS > 0 ? ` · ${elapsedS.toFixed(1)} s` : ''}{failed ? ` · ${failed} failed` : ''}</span>
            {sourceBadge}
          </div>
          <div className="progress-track"><span style={{ width: `${(scored / total) * 100}%` }} /></div>
          <div className="race-progress-foot">
            <span>{winner ? 'Winner verified in physics' : racing ? source === 'live' ? 'Fireworks + solver running' : 'Local solver running' : 'Standing by'}</span>
            {onShowModels && lanes.length > 0 && <button className="link-button" onClick={onShowModels}>Leaderboard →</button>}
          </div>
        </section>
      )}

      {started && (
        <div className="lane-grid" aria-label="Rescue race lanes">
          {lanes.map((lane) => {
            const isWinner = winner?.laneId === lane.laneId;
            const model = lane.modelId ?? lane.model;
            const cost = formatCost(lane.usage?.costUsd);
            return (
              <div
                key={lane.laneId}
                className={`lane tile ${isWinner ? 'winner' : ''} ${lane.status}`}
                title={[`${model} · ${lane.persona}`, lane.score !== undefined ? `score ${lane.score.toFixed(1)}` : lane.status, lane.outcome ? (lane.outcome.safe ? 'Safe' : 'Unsafe') : '', cost].filter(Boolean).join('\n')}
              >
                <ModelBadge model={lane.model} />
                <span className="tile-score">{lane.score !== undefined ? formatScore(lane.score) : lane.status === 'failed' ? 'Fail' : '···'}</span>
                <span className="sr-only">{model} {lane.persona} {lane.latencyMs !== undefined ? `${(lane.latencyMs / 1000).toFixed(1)}s` : ''} {cost}</span>
              </div>
            );
          })}
        </div>
      )}

      {winner && (
        <section className="winner-card">
          <div className="winner-label"><i /> Physics-verified winner</div>
          {(() => {
            const lane = lanes.find((item) => item.laneId === winner.laneId);
            return lane ? <div className="winner-by"><ModelBadge model={lane.model} /><strong>{lane.model}</strong><span>{lane.persona}</span></div> : null;
          })()}
          <div className="winner-score">
            <strong>{winner.score.toFixed(1)}</strong>
            <span>score · lower is better</span>
            <b className={winner.outcome.safe ? 'safe' : 'unsafe'}>{winner.outcome.safe ? 'Safe · 30 min' : 'Best available'}</b>
          </div>
          <p>{winner.plan.rationale}</p>
          <PlanActions actions={winner.plan.actions} />
          <button className="approve-button" onClick={onApprove} disabled={approved}>
            {approved ? '✓ Plan applied · recovering' : 'Approve & apply plan'}
          </button>
          <span className="human-note">Human decision required. No autopilot.</span>
        </section>
      )}
      {started && footer}
    </div>
  );
}
