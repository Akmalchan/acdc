import { useEffect, useRef, useState, type ReactNode } from 'react';

type WinState = 'open' | 'closing' | 'closed' | 'minimizing' | 'minimized' | 'restoring';

/** A macOS-style app window with working traffic-light buttons. */
export function MacWindow({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  const [state, setState] = useState<WinState>('open');
  const [zoomed, setZoomed] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const go = (mid: WinState, end: WinState, ms: number) => {
    setState(mid);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState(end), ms);
  };

  if (state === 'closed' || state === 'minimized') {
    return (
      <div className="mac-dock">
        <button
          type="button"
          className={`mac-pill ${state === 'minimized' ? 'is-min' : ''}`}
          onClick={() => go('restoring', 'open', 420)}
        >
          <span className="mac-pill__icon" aria-hidden="true" />
          {state === 'closed' ? `Reopen ${title}` : title}
        </button>
      </div>
    );
  }

  return (
    <div className={`mac-win is-${state} ${zoomed ? 'is-zoomed' : ''}`}>
      <div className="mac-win__titlebar" onDoubleClick={() => setZoomed((z) => !z)}>
        <div className="mac-lights">
          <button type="button" className="mac-light mac-light--close" aria-label="Close window" onClick={() => go('closing', 'closed', 320)}>
            <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 2.5l5 5M7.5 2.5l-5 5" /></svg>
          </button>
          <button type="button" className="mac-light mac-light--min" aria-label="Minimize window" onClick={() => go('minimizing', 'minimized', 420)}>
            <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2 5h6" /></svg>
          </button>
          <button type="button" className="mac-light mac-light--zoom" aria-label={zoomed ? 'Exit full size' : 'Full size'} onClick={() => setZoomed((z) => !z)}>
            <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2.6 6.9V2.6h4.3zM7.4 3.1v4.3H3.1z" /></svg>
          </button>
        </div>
        <div className="mac-win__title">
          <span className="mac-win__appicon" aria-hidden="true" />
          {title}
          {subtitle && <em>{subtitle}</em>}
        </div>
        <div className="mac-win__spacer" />
      </div>
      <div className="mac-win__body">{children}</div>
    </div>
  );
}
