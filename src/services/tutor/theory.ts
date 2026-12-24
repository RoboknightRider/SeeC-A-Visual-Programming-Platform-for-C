import type { TutorialLevel } from './levels';

export interface Theory {
  title: string;
  markdown: string;
  /** cache / live = the cleaned W3Schools text bundled from src/data/theory.json; metadata = SeeC's own text. */
  source: 'live' | 'cache' | 'metadata';
  url: string;
}

/**
 * The cleaned Theory of every level, written by `npm run generate-docs` (rag/registry_to_markdown.py)
 * and bundled with the app: no request, no scraping and no parsing at runtime, so the Theory tab
 * opens instantly in online and offline mode. The file holds cached W3Schools text and is kept out
 * of git; the glob makes it optional, so a fresh checkout still builds.
 */
const theoryBundle = (Object.values(
  import.meta.glob<{ levels: Record<string, Theory> }>('../../data/theory.json', { eager: true, import: 'default' }),
)[0]?.levels) ?? {};

/** Fallback when the bundle hasn't been generated: SeeC's own concept summary and example. */
function metadataTheory(level: TutorialLevel): Theory {
  const parts = [level.description];
  if (level.cCodeTemplate.completeProgram) parts.push('```c\n' + level.cCodeTemplate.completeProgram.trimEnd() + '\n```');
  return { title: level.w3schoolsReference.topic, markdown: parts.join('\n\n'), source: 'metadata', url: level.w3schoolsReference.url };
}

export function getTheory(level: TutorialLevel): Theory {
  return theoryBundle[level.id] ?? metadataTheory(level);
}
