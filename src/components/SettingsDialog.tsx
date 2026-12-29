import React from 'react';
import { ArrowDown, ArrowRight, Moon, RotateCcw, Sun, X } from 'lucide-react';
import {
  changeAISettings, resetSettings, setCodeSize, setGuideSize, setNodeLayout, setPaletteSize, useSettings,
  type CodeSize, type NodeLayout, type TextScale,
} from '../services/settings';
import { setSoundMuted, useSoundMuted } from '../services/sounds';
import { BENCHMARK_CODE_LIMIT, type AISettings } from '../shared/ai';

export type Theme = 'dark' | 'light';

interface Option<T extends string> {
  value: T;
  label: React.ReactNode;
}

/** A row of buttons, one of them chosen. */
function Choice<T extends string>({ label, value, options, onChange }: {
  label: string;
  value: T;
  options: Option<T>[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="flex shrink-0 rounded-lg border border-zinc-700 bg-zinc-950 p-1" role="group" aria-label={label}>
      {options.map(option => (
        <button
          key={option.value}
          type="button"
          onClick={() => onChange(option.value)}
          aria-pressed={value === option.value}
          className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${value === option.value ? 'bg-emerald-600 text-white' : 'text-zinc-400 hover:text-zinc-100'}`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

const ON_OFF: Option<'on' | 'off'>[] = [{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }];

function OnOff({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return <Choice label={label} value={on ? 'on' : 'off'} options={ON_OFF} onChange={value => onChange(value === 'on')} />;
}

function Row({ title, text, control, children }: {
  title: string;
  text: string;
  control: React.ReactNode;
  /** Below the row, over its whole width. */
  children?: React.ReactNode;
}) {
  return (
    <div className="py-3">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <h3 className="text-sm font-medium">{title}</h3>
          <p className="mt-1 text-xs text-zinc-400">{text}</p>
        </div>
        {control}
      </div>
      {children}
    </div>
  );
}

function Slider({ label, value, min, max, step, from, to, onChange }: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  /** What the left and right ends mean. */
  from: string;
  to: string;
  onChange: (value: number) => void;
}) {
  return (
    <div className="mt-2">
      <input
        type="range"
        aria-label={label}
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={event => onChange(Number(event.target.value))}
        className="w-full accent-emerald-600"
      />
      <div className="flex justify-between text-[11px] text-zinc-400"><span>{from}</span><span>{to}</span></div>
    </div>
  );
}

const Value = ({ children }: { children: React.ReactNode }) => (
  <span className="shrink-0 font-mono text-xs text-zinc-300">{children}</span>
);

const SectionTitle = ({ children }: { children: React.ReactNode }) => (
  <h3 className="mt-3 border-t border-zinc-800 pt-4 text-[11px] font-bold uppercase tracking-wider text-zinc-400">{children}</h3>
);

/** The limit both servers use until the learner picks one (SEEC_LOCAL_MIN_LOGPROB). */
function useServerCodeLimit(): number | 'off' {
  const [limit, setLimit] = React.useState<number | 'off'>(BENCHMARK_CODE_LIMIT);
  React.useEffect(() => {
    let mounted = true;
    fetch('/api/ai-status')
      .then(response => (response.ok ? response.json() : null))
      .then((status: { codeCheckLimit?: number | 'off' } | null) => {
        if (mounted && status?.codeCheckLimit !== undefined) setLimit(status.codeCheckLimit);
      })
      .catch(() => { /* the server can't say: show the usual limit */ });
    return () => { mounted = false; };
  }, []);
  return limit;
}

function AISection({ ai }: { ai: AISettings }) {
  const serverLimit = useServerCodeLimit();
  const limit = ai.codeCheckLimit ?? serverLimit;
  return (
    <>
      <SectionTitle>AI answers</SectionTitle>
      <Row
        title="Answer length"
        text="How much the AI writes in Chat and the Tutor tab."
        control={(
          <Choice
            label="Answer length"
            value={ai.answerLength}
            options={[{ value: 'short', label: 'Short' }, { value: 'normal', label: 'Normal' }, { value: 'detailed', label: 'Detailed' }]}
            onChange={answerLength => changeAISettings({ answerLength })}
          />
        )}
      />

      <SectionTitle>Offline AI only</SectionTitle>
      <Row
        title="Warn about uncertain code"
        text="Warns, or shows a tested guide, when the model was unsure of the code it wrote. It can miss mistakes and flag correct code."
        control={(
          <OnOff
            label="Warn about uncertain code"
            on={limit !== 'off'}
            // Back on: the server's own limit, unless that is what turned it off.
            onChange={on => changeAISettings({ codeCheckLimit: !on ? 'off' : serverLimit === 'off' ? BENCHMARK_CODE_LIMIT : null })}
          />
        )}
      >
        {limit !== 'off' && (
          <>
            <Slider
              label="Log-probability limit"
              value={limit}
              min={-0.3}
              max={-0.005}
              step={0.005}
              from="Fewer warnings"
              to="More warnings"
              onChange={codeCheckLimit => changeAISettings({ codeCheckLimit })}
            />
            <p className="mt-1 text-[11px] text-zinc-400">
              Log-probability limit: <span className="font-mono">{limit.toFixed(3)}</span>
            </p>
          </>
        )}
      </Row>
      <Row
        title="Creativity"
        text="Low gives steadier answers; high gives more varied ones, with more mistakes."
        control={<Value>{ai.temperature.toFixed(1)}</Value>}
      >
        <Slider
          label="Creativity"
          value={ai.temperature}
          min={0}
          max={1}
          step={0.1}
          from="Steady"
          to="Varied"
          onChange={temperature => changeAISettings({ temperature })}
        />
      </Row>
      <Row
        title="Ready-made guides"
        text="Answers with SeeC's tested guides when one fits. Off: the model writes every answer it can."
        control={<OnOff label="Ready-made guides" on={ai.guideCards} onChange={guideCards => changeAISettings({ guideCards })} />}
      />
      <Row
        title="Look things up online"
        text="Searches trusted C websites when SeeC's lessons don't cover a question."
        control={<OnOff label="Look things up online" on={ai.webLookup} onChange={webLookup => changeAISettings({ webLookup })} />}
      />
    </>
  );
}

const THEMES: Option<Theme>[] = [
  { value: 'light', label: <><Sun size={14} /> Light</> },
  { value: 'dark', label: <><Moon size={14} /> Dark</> },
];
const LAYOUTS: Option<NodeLayout>[] = [
  { value: 'vertical', label: <><ArrowDown size={14} /> Vertical</> },
  { value: 'horizontal', label: <><ArrowRight size={14} /> Horizontal</> },
];
const SIZES: Option<CodeSize>[] = [
  { value: 'small', label: 'Small' }, { value: 'medium', label: 'Medium' }, { value: 'large', label: 'Large' },
];
const SCALES: Option<TextScale>[] = [
  { value: 'normal', label: 'Normal' }, { value: 'large', label: 'Large' }, { value: 'larger', label: 'Extra large' },
];

export function SettingsDialog({
  open,
  theme,
  onClose,
  onThemeChange,
}: {
  open: boolean;
  theme: Theme;
  onClose: () => void;
  onThemeChange: (theme: Theme) => void;
}) {
  const settings = useSettings();
  const muted = useSoundMuted();

  React.useEffect(() => {
    if (!open) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [open, onClose]);

  if (!open) return null;

  const resetAll = () => {
    resetSettings();
    onThemeChange('dark');
    if (muted) setSoundMuted(false);
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        data-tour="settings-window"
        className="flex max-h-full w-full max-w-lg flex-col rounded-xl border border-zinc-700 bg-zinc-900 text-zinc-100 shadow-2xl"
      >
        <div className="flex items-start justify-between p-5 pb-4">
          <div>
            <h2 id="settings-title" className="text-lg font-semibold">Settings</h2>
            <p className="mt-1 text-sm text-zinc-400">Changes are saved in this browser and apply at once.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-white"
            aria-label="Close settings"
          >
            <X size={18} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto border-t border-zinc-800 px-5 pb-3 pt-1">
          <Row
            title="Appearance"
            text="Choose a light or dark workspace."
            control={<Choice label="Color theme" value={theme} options={THEMES} onChange={onThemeChange} />}
          />
          <Row
            title="Node layout"
            text="Arrange the nodes from top to bottom or from left to right."
            control={<Choice label="Node layout" value={settings.nodeLayout} options={LAYOUTS} onChange={setNodeLayout} />}
          />
          <Row
            title="Code text size"
            text="For the Code panel and the terminal."
            control={<Choice label="Code text size" value={settings.codeSize} options={SIZES} onChange={setCodeSize} />}
          />
          <Row
            title="Node palette text size"
            text="For the list of nodes on the left."
            control={<Choice label="Node palette text size" value={settings.paletteSize} options={SCALES} onChange={setPaletteSize} />}
          />
          <Row
            title="Guide card text size"
            text="For the steps, theory and tutor in the levels."
            control={<Choice label="Guide card text size" value={settings.guideSize} options={SCALES} onChange={setGuideSize} />}
          />
          <Row
            title="Sound effects"
            text="Played in the tutorial levels."
            control={<OnOff label="Sound effects" on={!muted} onChange={on => setSoundMuted(!on)} />}
          />
          <AISection ai={settings.ai} />
        </div>
        <div className="flex justify-end border-t border-zinc-800 px-5 py-3">
          <button
            type="button"
            onClick={resetAll}
            className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-white"
          >
            <RotateCcw size={14} /> Reset to defaults
          </button>
        </div>
      </section>
    </div>
  );
}
