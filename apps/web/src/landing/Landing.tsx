import { useEffect, useRef, type MouseEvent, type ReactNode } from 'react';
import { HeroTwin } from './HeroTwin';
import { HeroStorm } from './HeroStorm';
import { MacWindow } from './MacWindow';
import { ArchitectureDiagram, BenchChart, PowerDensity, ThermalRuler, VoxelGrid } from './Diagrams';
import { Bolt, Wordmark } from './Wordmark';
import './landing.css';

const REPO = 'https://github.com/Akmalchan/acdc';
const DASH = '#/app';

function scrollTo(e: MouseEvent, id: string) {
  e.preventDefault();
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function Section({ id, kicker, title, lede, children, className = '' }: {
  id: string; kicker: string; title: ReactNode; lede?: ReactNode; children: ReactNode; className?: string;
}) {
  return (
    <section id={id} className={`l-section ${className}`}>
      <div className="l-wrap">
        <header className="l-head" data-reveal>
          <div className="l-kicker"><span>{kicker}</span></div>
          <h2>{title}</h2>
          {lede && <p className="l-lede">{lede}</p>}
        </header>
        {children}
      </div>
    </section>
  );
}

const INCIDENTS = [
  {
    when: 'Nov 27, 2025', who: 'CME Group', where: 'CyrusOne CHI1 · Aurora, IL',
    stat: '~10 h', statLabel: 'markets halted', line: 'Chiller plant failure. Hall passed 100 °F.',
    src: 'https://fortune.com/2025/11/30/cme-outage-financial-markets-data-center-cyrusone-aurora-illinois/',
  },
  {
    when: 'Jul 19, 2022', who: 'Google Cloud', where: 'europe-west2-a · London',
    stat: '12 h 12 m', statLabel: 'total impact', line: 'Two chillers failed in 39 °C heat.',
    src: 'https://status.cloud.google.com/incidents/fmEL9i2fArADKawkZAa2',
  },
  {
    when: 'Aug 30, 2023', who: 'Microsoft Azure', where: 'Australia East · Sydney',
    stat: '5 of 5', statLabel: 'running chillers faulted', line: 'A voltage sag; 1 of 2 standbys recovered.',
    src: 'https://www.itnews.com.au/news/microsoft-had-three-staff-at-australian-data-centre-campus-when-azure-went-out-599849',
  },
];

const MODELS = [
  { name: 'GLM Latest', id: 'glm-latest' },
  { name: 'Kimi K3.1 Pro Ultra-fast', id: 'kimi-k3p1-pro-ultrafast' },
  { name: 'GLM Fast Latest', id: 'glm-fast-latest' },
  { name: 'MiniMax M4', id: 'minimax-m4' },
];
const PERSONAS = ['Safety-first', 'Migrator', 'Energy saver', 'Throttler'];
const ACTIONS = ['migrate_jobs', 'power_cap', 'set_fan', 'set_supply', 'economizer', 'start_backup', 'shed', 'coolant_flow'];

export default function Landing() {
  const rootRef = useRef<HTMLDivElement>(null);
  const markRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    document.documentElement.classList.add('acdc-landing');
    const els = rootRef.current?.querySelectorAll('[data-reveal]') ?? [];
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); }
    }, { rootMargin: '0px 0px -40px 0px', threshold: 0 });
    els.forEach((el) => io.observe(el));
    return () => { io.disconnect(); document.documentElement.classList.remove('acdc-landing'); };
  }, []);

  return (
    <div className="landing" ref={rootRef}>
      <div className="l-bg" aria-hidden="true" />

      <nav className="l-nav">
        <div className="l-wrap l-nav__in">
          <a href="#/" className="l-nav__brand" onClick={(e) => { e.preventDefault(); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>
            <Wordmark size="sm" />
          </a>
          <div className="l-nav__links">
            <a href="#problem" onClick={(e) => scrollTo(e, 'problem')}>Problem</a>
            <a href="#how" onClick={(e) => scrollTo(e, 'how')}>How it works</a>
            <a href="#internals" onClick={(e) => scrollTo(e, 'internals')}>Physics</a>
            <a href="#race" onClick={(e) => scrollTo(e, 'race')}>The race</a>
            <a href="#benchmark" onClick={(e) => scrollTo(e, 'benchmark')}>Results</a>
          </div>
          <div className="l-nav__cta">
            <a className="l-link" href={REPO} target="_blank" rel="noreferrer">GitHub</a>
            <a className="l-btn l-btn--sm" href={DASH}>Open the dashboard</a>
          </div>
        </div>
      </nav>

      {/* ---------------- hero ---------------- */}
      <header className="l-hero">
        <div className="l-hero__storm"><HeroStorm anchorRef={markRef} /></div>
        <div className="l-wrap">
          <div className="l-hero__badge" data-reveal>
            <span className="pulse" />
            Digital twin for data-center cooling failures
          </div>
          <h1 className="l-hero__mark" data-reveal ref={markRef}>
            <Wordmark size="xl" />
          </h1>
          <p className="l-hero__tag" data-reveal>AC for your DC.</p>
          <p className="l-hero__pitch" data-reveal>
            Cooling fails. AI writes 16 rescue plans. Physics tests every one. You approve the safest.
          </p>
          <div className="l-hero__ctas" data-reveal>
            <a className="l-btn" href={DASH}>
              Open the dashboard
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10M9 4l4 4-4 4" /></svg>
            </a>
            <a className="l-btn l-btn--ghost" href="#how" onClick={(e) => scrollTo(e, 'how')}>How it works</a>
          </div>
          <div className="l-hero__twin" data-reveal>
            <MacWindow title="AC/DC — Hall A" subtitle="top-down · illustration">
              <HeroTwin />
            </MacWindow>
          </div>
          <dl className="l-hero__facts" data-reveal>
            <div><dt>16</dt><dd>AI plans per incident</dd></div>
            <div><dt>30 min</dt><dd>simulated ahead, per plan</dd></div>
            <div><dt>−45%</dt><dd>GPU-min lost vs playbook</dd></div>
            <div><dt>1 click</dt><dd>human approval, always</dd></div>
          </dl>
        </div>
      </header>

      {/* ---------------- problem ---------------- */}
      <Section id="problem" kicker="01 · The problem" title={<>Cooling fails. <span className="dim">The clock starts.</span></>}>
        <div className="incidents">
          {INCIDENTS.map((inc, i) => (
            <a className="incident" key={inc.who} href={inc.src} target="_blank" rel="noreferrer" data-reveal style={{ ['--i' as string]: i }}>
              <div className="incident__top"><time>{inc.when}</time><span className="incident__who">{inc.who}</span></div>
              <div className="incident__stat"><strong>{inc.stat}</strong><span>{inc.statLabel}</span></div>
              <h3>{inc.where}</h3>
              <p>{inc.line}</p>
              <span className="incident__src">Source ↗</span>
            </a>
          ))}
        </div>

        <div className="density-wrap" data-reveal>
          <div className="density-copy">
            <h3>AI racks draw 3.5× the power.</h3>
            <p className="big-line">Minutes, <span className="dim">not hours.</span></p>
          </div>
          <PowerDensity />
        </div>
      </Section>

      {/* ---------------- how ---------------- */}
      <Section id="how" kicker="02 · How it works" title={<>AI proposes. <span className="accent">Physics disposes.</span></>}>
        <ol className="steps">
          {[
            ['Detect', 'A chiller trips in the twin.', '01'],
            ['Race', '4 models × 4 personas write plans.', '02'],
            ['Verify & approve', 'The solver tests each. You click Approve.', '03'],
          ].map(([t, d, n], i) => (
            <li key={t} className="step" data-reveal style={{ ['--i' as string]: i }}>
              <span className="step__n">{n}</span>
              <h3>{t}</h3>
              <p>{d}</p>
              <StepGlyph k={i} />
            </li>
          ))}
        </ol>

        <div className="arch-wrap" data-reveal>
          <div className="arch-wrap__head">
            <span>System architecture</span>
            <span className="mono dim">one TypeScript solver · browser, server, benchmark</span>
          </div>
          <ArchitectureDiagram />
        </div>
      </Section>

      {/* ---------------- internals ---------------- */}
      <Section id="internals" kicker="03 · Under the hood" title={<>Real physics. <span className="dim">Honestly scoped.</span></>} className="l-section--internals">
        <div className="hood">
          <div className="hood__grid" data-reveal>
            <VoxelGrid />
            <div className="hood__gridcopy">
              <h3>The room is a 3D grid.</h3>
              <div className="chips">
                <span>0.5 m cells</span><span>racks add heat</span><span>CRAH units cool</span><span>liquid loop</span><span>chiller plant</span><span>real weather</span>
              </div>
            </div>
          </div>

          <div className="eqs">
            <Eq n="1" title="Airflow" data-reveal>
              <div className="eq"><span>∇²φ = −q</span><span className="eq__sep">,</span><span><b>u</b> = −∇φ</span></div>
              <p>Potential flow, SOR solve</p>
            </Eq>
            <Eq n="2" title="Heat transport" data-reveal>
              <div className="eq"><span>T<sup>n+1</sup>(x) = T<sup>n</sup>(x − <b>u</b>Δt) + κ∇²T Δt</span></div>
              <p>Semi-Lagrangian advection + diffusion</p>
            </Eq>
            <Eq n="3" title="Rack heat" data-reveal>
              <div className="eq"><span>ΔT = Q<sub>air</sub>Δt / (ρ c<sub>p</sub> V)</span></div>
              <p>ρ = 1.2 kg/m³ · c<sub>p</sub> = 1005 J/kg·K</p>
            </Eq>
            <Eq n="4" title="Liquid loop" data-reveal>
              <div className="eq"><span>C · dT<sub>c</sub>/dt = Q<sub>liquid</sub> − Q<sub>chiller</sub></span></div>
              <p>Lumped CDU loop, weather-dependent chillers</p>
            </Eq>
          </div>

          <div className="hood__health" data-reveal>
            <div className="hood__health-head">
              <h3>When racks fail</h3>
              <p>ASHRAE TC 9.9 Class A1 · solver limits, °C</p>
            </div>
            <ThermalRuler />
          </div>

          <div className="score" data-reveal>
            <div className="score__label">Plan score · lower wins</div>
            <div className="score__eq">
              <span><b>1000</b>×tripped</span><i>+</i>
              <span><b>100</b>×over limit</span><i>+</i>
              <span>GPU-min lost</span><i>+</i>
              <span><b>0.1</b>×kWh</span>
            </div>
          </div>

          <div className="hood__cols">
            <div className="hood__card" data-reveal><div className="hood__num">36,864</div><h4>GPU particles in the 3D twin</h4></div>
            <div className="hood__card" data-reveal><div className="hood__num">185 ms</div><h4>to simulate 30 min · 48 racks</h4></div>
            <div className="hood__card" data-reveal><div className="hood__num">30</div><h4>solver tests passing</h4></div>
          </div>

          <aside className="honest" data-reveal>
            <div className="honest__tag">Not CFD-certified</div>
            <p>
              Screening-level fast-fluid model, same class as Han et al., <em>Energy and Buildings</em> 2020{' '}
              (<a href="https://doi.org/10.1016/j.enbuild.2020.110599" target="_blank" rel="noreferrer">doi</a>).{' '}
              <a href={`${REPO}/blob/main/packages/sim/REVIEW.md`} target="_blank" rel="noreferrer">Solver review ↗</a>
            </p>
          </aside>
        </div>
      </Section>

      {/* ---------------- race ---------------- */}
      <Section id="race" kicker="04 · The race · illustration" title={<>Sixteen plans. <span className="dim">One survivor.</span></>}>
        <div className="race" data-reveal>
          <div className="race__matrix">
            <div className="race__corner">model × persona</div>
            {PERSONAS.map((p) => <div className="race__col" key={p}>{p}</div>)}
            {MODELS.map((m, r) => (
              <div className="race__rowwrap" key={m.id}>
                <div className="race__row"><strong>{m.name}</strong><code>{m.id}</code></div>
                {PERSONAS.map((p, c) => {
                  const k = r * 4 + c;
                  const win = k === 9;
                  const fail = k === 3 || k === 14;
                  return (
                    <div className={`race__cell ${win ? 'win' : ''} ${fail ? 'fail' : ''}`} key={p} style={{ ['--d' as string]: `${(k * 97) % 1100}ms`, ['--w' as string]: `${win ? 96 : 28 + ((k * 41) % 58)}%` }}>
                      <i />
                      <span>{fail ? 'unsafe' : win ? 'winner' : 'scored'}</span>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          <p className="race__note">Illustrative lanes. Live ones stream into the dashboard.</p>
        </div>

        <div className="pipeline">
          {[
            ['1', '16 plans', 'in parallel'],
            ['2', '30-min sim', 'for every plan'],
            ['3', 'Repair', 'if none is safe'],
            ['4', 'Approve', 'a human clicks'],
          ].map(([n, t, d], i) => (
            <div className="pipe" key={t} data-reveal style={{ ['--i' as string]: i }}>
              <div className="pipe__k">{n}</div>
              <div className="pipe__t">{t}</div>
              <p>{d}</p>
            </div>
          ))}
        </div>

        <div className="safety" data-reveal>
          <h3>The AI never touches hardware.</h3>
          <div className="safety__schema">
            <span className="safety__lbl">The only 8 actions it can propose</span>
            <div>{ACTIONS.map((a) => <code key={a}>{a}</code>)}</div>
          </div>
        </div>
      </Section>

      {/* ---------------- benchmark ---------------- */}
      <Section
        id="benchmark"
        kicker="05 · Results"
        title={<>Measured, <span className="dim">not claimed.</span></>}
        lede="Live run · 150 held-out scenarios frozen before testing · 30-min horizon"
      >
        <div data-reveal>
          <BenchChart />
        </div>
        <div className="bench-stats" data-reveal>
          <div><strong>−45%</strong><span>GPU time lost vs the paper playbook</span></div>
          <div><strong>−17%</strong><span>racks shut down vs the playbook</span></div>
          <div><strong>2.2 s</strong><span>to the first safe plan</span></div>
        </div>
        <p className="bench-foot" data-reveal>
          Where we don't win: safe rate ties the playbook (29.3% each), the playbook finds a safe plan faster (0.15 s), and no arm keeps racks safe when every chiller fails.{' '}
          <a href={`${REPO}/blob/main/bench/REPORT.md`} target="_blank" rel="noreferrer">Full report ↗</a>
        </p>
      </Section>

      {/* ---------------- fireworks ---------------- */}
      <section className="l-section l-fw">
        <div className="l-wrap">
          <div className="fw" data-reveal>
            <div className="fw__copy">
              <div className="l-kicker"><span>06 · Built with Fireworks</span></div>
              <h2>Speed is the safety feature.</h2>
              <p>16 open-model calls in parallel on a Fireworks Nexus Pass.</p>
            </div>
            <div className="fw__models">
              {MODELS.map((m) => (
                <div className="fw__model" key={m.id}>
                  <strong>{m.name}</strong>
                  <code>{m.id}</code>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="l-final">
        <div className="l-wrap" data-reveal>
          <Bolt className="l-final__bolt" />
          <h2>Trip a chiller. Watch the race.</h2>
          <div className="l-hero__ctas">
            <a className="l-btn" href={DASH}>Open the dashboard</a>
            <a className="l-btn l-btn--ghost" href={REPO} target="_blank" rel="noreferrer">View on GitHub</a>
          </div>
        </div>
      </section>

      <footer className="l-foot">
        <div className="l-wrap l-foot__in">
          <Wordmark size="sm" />
          <p className="l-foot__fine">Screening-level model, not CFD-certified. Incident hall layouts are assumed. Fireworks Ultra-fast Buildathon, Dec 2026.</p>
          <a className="l-link" href={REPO} target="_blank" rel="noreferrer">github.com/Akmalchan/acdc ↗</a>
        </div>
      </footer>
    </div>
  );
}

function Eq({ n, title, children, ...rest }: { n: string; title: string; children: ReactNode; 'data-reveal'?: boolean }) {
  return (
    <div className="eqcard" {...rest}>
      <div className="eqcard__head"><span>{n}</span>{title}</div>
      {children}
    </div>
  );
}

function StepGlyph({ k }: { k: number }) {
  if (k === 0) {
    return (
      <svg className="glyph" viewBox="0 0 240 90" aria-hidden="true">
        {Array.from({ length: 10 }, (_, i) => (
          <rect key={i} x={10 + i * 22} y={22} width={16} height={46} rx={2} className={i > 5 ? 'hot' : ''} style={{ animationDelay: `${i * 90}ms` }} />
        ))}
        <path d="M6 80 H234" className="ln" />
      </svg>
    );
  }
  if (k === 1) {
    return (
      <svg className="glyph" viewBox="0 0 240 90" aria-hidden="true">
        {Array.from({ length: 8 }, (_, i) => (
          <g key={i}>
            <rect x={10} y={8 + i * 10} width={220} height={4} rx={2} className="track" />
            <rect x={10} y={8 + i * 10} width={60 + ((i * 67) % 150)} height={4} rx={2} className={`bar ${i === 3 ? 'win' : ''}`} style={{ animationDelay: `${i * 120}ms` }} />
          </g>
        ))}
      </svg>
    );
  }
  return (
    <svg className="glyph" viewBox="0 0 240 90" aria-hidden="true">
      <path d="M10 34 H230" className="limit" />
      <text x="230" y="47" textAnchor="end" className="glyph__t">32 °C limit</text>
      <path d="M10 70 C 60 70, 80 16, 120 14 S 190 22, 230 20" className="curve bad" />
      <path d="M10 70 C 60 70, 80 46, 120 50 S 190 62, 230 64" className="curve good" />
      <text x="230" y="12" textAnchor="end" className="glyph__t glyph__t--bad">rejected</text>
      <text x="230" y="84" textAnchor="end" className="glyph__t glyph__t--ok">approved</text>
      <circle cx="230" cy="64" r="4" className="dotok" />
    </svg>
  );
}
