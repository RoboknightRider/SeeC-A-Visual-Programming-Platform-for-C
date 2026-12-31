/** What the learner tuned in the Settings dialog, kept in localStorage. The theme and the sound have their own keys. */
import { useSyncExternalStore } from 'react';
import { readJson, writeJson } from '../lib/storage';
import { DEFAULT_AI_SETTINGS, parseAISettings, type AISettings } from '../shared/ai';

export const CODE_SIZES = { small: 12, medium: 14, large: 17 };
export type CodeSize = keyof typeof CODE_SIZES;
/** How much bigger the node palette and the guide card are drawn. */
export const TEXT_SCALES = { normal: 1, large: 1.2, larger: 1.4 };
export type TextScale = keyof typeof TEXT_SCALES;

/** Which way Auto Layout runs a program: down the canvas, or from left to right. */
export type NodeLayout = 'vertical' | 'horizontal';

export interface Settings {
  nodeLayout: NodeLayout;
  /** Text size of the Code panel and the terminal. */
  codeSize: CodeSize;
  paletteSize: TextScale;
  guideSize: TextScale;
  ai: AISettings;
}

const STORAGE_KEY = 'seec-settings';
const DEFAULTS: Settings = { nodeLayout: 'vertical', codeSize: 'medium', paletteSize: 'normal', guideSize: 'normal', ai: DEFAULT_AI_SETTINGS };
const listeners = new Set<() => void>();

const readScale = (value: unknown): TextScale =>
  (typeof value === 'string' && Object.hasOwn(TEXT_SCALES, value) ? value as TextScale : 'normal');

function load(): Settings {
  const saved = readJson(STORAGE_KEY);
  return {
    nodeLayout: saved?.nodeLayout === 'horizontal' ? 'horizontal' : 'vertical',
    codeSize: Object.hasOwn(CODE_SIZES, saved?.codeSize) ? saved.codeSize : DEFAULTS.codeSize,
    paletteSize: readScale(saved?.paletteSize),
    guideSize: readScale(saved?.guideSize),
    ai: parseAISettings(saved?.ai),
  };
}

let settings = load();

function save(next: Settings) {
  settings = next;
  writeJson(STORAGE_KEY, next);
  listeners.forEach(listener => listener());
}

const getSettings = () => settings;
/** Sent with every hint and chat question. */
export const getAISettings = () => settings.ai;
export const setNodeLayout = (nodeLayout: NodeLayout) => save({ ...settings, nodeLayout });
export const setCodeSize = (codeSize: CodeSize) => save({ ...settings, codeSize });
export const setPaletteSize = (paletteSize: TextScale) => save({ ...settings, paletteSize });
export const setGuideSize = (guideSize: TextScale) => save({ ...settings, guideSize });
export const changeAISettings = (change: Partial<AISettings>) => save({ ...settings, ai: { ...settings.ai, ...change } });
export const resetSettings = () => save(DEFAULTS);

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** One setting: the component draws again only when that one changes. */
export const useSetting = <K extends keyof Settings>(key: K): Settings[K] => useSyncExternalStore(subscribe, () => settings[key]);
/** All of them, for the Settings dialog. */
export const useSettings = () => useSyncExternalStore(subscribe, getSettings);
