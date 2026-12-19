/**
 * FLIDIS Design System — reusable class recipes.
 * Tokens are defined in src/styles/theme.css (prefixed `fds-`).
 */

/* ── Layout shells ──────────────────────────────────────── */

export const pageShell =
  'flex-1 flex flex-col bg-fds-surface-base h-full overflow-hidden';

export const mainArea =
  'flex-1 flex items-center justify-center p-4 md:p-8 overflow-hidden';

// `maxWidth` lets the participant view shrink the simulator to a centred
// ~70vw box (rather than the experimenter view's wide 1800px cap), so the PFD
// doesn't stretch edge-to-edge on the participant's fullscreen display.
export const splitFrame = (maxWidth = 'max-w-[1800px]') =>
  `flex flex-col md:flex-row w-full ${maxWidth} h-full max-h-[73.5vh] border border-fds-border rounded-2xl overflow-hidden shadow-2xl bg-fds-surface`;

// One consistent control-panel width across every modality (md:w-96 = 24rem,
// +10% = 26.4rem). No per-modality override — keep the simulator uniform.
// `side` places the panel left or right of the PFD (handedness, see
// useControlPanelSide): on the left the divider + flex order flip.
export const controlPanel = (width = 'md:w-[26.4rem]', side: 'left' | 'right' = 'right') =>
  `w-full ${width} bg-fds-surface-card border-t md:border-t-0 ${side === 'left' ? 'order-1 md:border-r' : 'order-2 md:border-l'} border-fds-border flex flex-col h-[45vh] md:h-full z-10 shrink-0`;

export const pfdViewport = (side: 'left' | 'right' = 'right') =>
  `flex-[2] h-full flex items-center justify-center bg-fds-surface relative ${side === 'left' ? 'order-2' : 'order-1'} overflow-hidden`;

/**
 * Dev log panel column — sits to the right of the PFD viewport. The
 * active modality registers its interpreter log via host.registerLogSource;
 * when registered, PFDHost renders this column. Fixed width on desktop
 * so the column doesn't squeeze the PFD; stacks below on mobile.
 */
export const logPanelColumn =
  'w-full md:w-96 bg-fds-surface-card border-t md:border-t-0 md:border-l border-fds-border flex flex-col order-3 h-[40vh] md:h-full shrink-0 overflow-hidden';

/* ── Typography ─────────────────────────────────────────── */

export const label =
  'text-xs font-bold text-fds-text-muted uppercase tracking-widest';

export const sectionHeader = `${label} border-b border-fds-border pb-2`;

/* ── Tables (metrics view) ──────────────────────────── */

export const thBase =
  'text-left text-[10px] font-bold uppercase tracking-wider px-3 py-2 border-b border-fds-border-subtle';
export const thNum =
  'text-right text-[10px] font-bold uppercase tracking-wider px-3 py-2 border-b border-fds-border-subtle';
export const tdBase = 'text-left  px-3 py-1.5';
export const tdNum  = 'text-right px-3 py-1.5';

/* ── Form controls ──────────────────────────────────────── */

export const select =
  'bg-fds-surface-card border border-fds-border-subtle text-fds-text text-sm rounded-md px-3 py-2 focus:outline-none focus:border-fds-accent-strong transition-colors cursor-pointer';

/* ── Buttons ────────────────────────────────────────────── */

// Focus ring shared by all keypad-style buttons so the joystick
// modality can highlight the currently-selected cell. Uses `:focus`
// (not `:focus-visible`) because Chrome's `:focus-visible` heuristic
// doesn't reliably fire on programmatic `.focus()` calls — the
// joystick nav layer would leave the user without any indication of
// which cell is selected. Trade-off: mouse clicks on touch.keypad
// briefly show the ring too, which is mild visual noise but worth
// it for the joystick modality's correctness.
const FOCUS_RING =
  'focus:outline-none focus:ring-2 focus:ring-fds-accent focus:ring-offset-2 focus:ring-offset-fds-surface';

export const modeBtn = (active: boolean, extra = '') =>
  `text-xs font-bold border transition-colors ${FOCUS_RING} ${
    active
      ? 'bg-fds-accent-strong/20 border-fds-accent-mid text-fds-accent'
      : 'bg-fds-surface-raised border-fds-border-subtle text-fds-text-secondary hover:border-fds-text-muted'
  } ${extra}`.trim();

export const enterBtn = (enabled: boolean) =>
  `w-full font-bold tracking-widest text-lg py-4 rounded-xl border transition-colors shadow-sm ${FOCUS_RING} ${
    enabled
      ? 'bg-fds-success hover:brightness-110 active:brightness-125 text-white border-fds-success cursor-pointer'
      : 'bg-fds-success-tint text-fds-success border-fds-success-tint-border cursor-not-allowed'
  }`;

export const keypadDigit =
  `bg-fds-surface-raised hover:brightness-110 active:brightness-125 text-fds-text font-mono text-xl py-4 rounded-xl border border-fds-border-subtle transition-colors shadow-sm disabled:cursor-not-allowed ${FOCUS_RING}`;

export const playbackBtn =
  'transition-colors p-1.5 rounded hover:bg-fds-surface-raised';

/* ── Panels ─────────────────────────────────────────────── */

export const panelHeader =
  'p-4 border-b border-fds-border bg-fds-surface-base';

/* ── Instruments ────────────────────────────────────────── */

export const instrumentWrap =
  'rounded-xl overflow-hidden shadow-fds-instrument border border-fds-inst-border/50';

export const tapeBg = 'bg-fds-inst/80 overflow-hidden';

export const tapeLabel = 'text-fds-accent font-bold z-20 bg-fds-inst/90';

export const tapeLabelBorder = 'border-fds-inst-border';

export const activeBorder = (on: boolean) =>
  on ? 'border-fds-accent' : 'border-fds-text';

export const activeText = (on: boolean) =>
  on ? 'text-fds-accent' : 'text-fds-text';

export const stagedLine = 'bg-fds-staged shadow-fds-staged-glow';

/* ── Callout banner ────────────────────────────────────── */

export const calloutBanner =
  'px-4 py-3 bg-fds-accent-strong/20 border-b border-fds-accent-mid/30 text-sm font-bold text-fds-text font-mono tracking-wide truncate shrink-0';

/* ── Assessment overlay ─────────────────────────────────── */

export const assessmentOverlay =
  'fixed inset-0 z-50 flex items-center justify-center bg-black/90 backdrop-blur-sm';

export const assessmentCard =
  'w-full max-w-5xl max-h-[90vh] overflow-y-auto rounded-3xl bg-fds-surface-card backdrop-blur-xl border border-fds-border p-8 shadow-2xl flex flex-col gap-6 relative';

export const assessmentRow =
  'flex flex-col gap-3 p-4 rounded-xl bg-fds-surface/50 border border-fds-border';

export const assessmentSubmitBtn = (enabled: boolean) =>
  `w-full py-4 rounded-xl font-bold text-sm transition-all ${
    enabled
      ? 'bg-fds-accent-strong hover:brightness-110 active:brightness-125 text-white shadow-fds-accent-glow cursor-pointer'
      : 'bg-fds-surface-raised text-fds-text-dim cursor-not-allowed'
  }`;

/* ── Utilities ──────────────────────────────────────────── */

export const divider = 'w-px h-5 bg-fds-border shrink-0';

export const tx = 'transition-colors duration-300';
