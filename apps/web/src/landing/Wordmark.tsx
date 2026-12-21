import { useId } from 'react';

/** Original AC/DC wordmark: Unbounded letters with a lightning-bolt slash. */
export function Bolt({ className }: { className?: string }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg className={className} viewBox="0 0 40 64" aria-hidden="true">
      <defs>
        <linearGradient id={`b${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#5fd4ff" />
          <stop offset="0.55" stopColor="#7ff0e0" />
          <stop offset="1" stopColor="#ff7a3d" />
        </linearGradient>
      </defs>
      <path d="M27 1 4 37h13L11 63 37 24H23.5L31 1z" fill={`url(#b${id})`} />
    </svg>
  );
}

export function Wordmark({ size = 'md' }: { size?: 'sm' | 'md' | 'xl' }) {
  return (
    <span className={`wordmark wordmark--${size}`} aria-label="AC/DC">
      <span aria-hidden="true">AC</span>
      <Bolt className="wordmark__bolt" />
      <span aria-hidden="true">DC</span>
    </span>
  );
}
