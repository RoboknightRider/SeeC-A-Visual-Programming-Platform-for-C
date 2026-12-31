import React from 'react';
import { ExternalLink } from 'lucide-react';
import type { TutorialLevel } from '../../services/tutorApi';
import { getTheory } from '../../services/tutor/theory';
import { Markdown } from '../Markdown';
import { MARKDOWN_CLASSES } from './AnswerNotes';

const Heading = ({ children }: { children: React.ReactNode }) => (
  <h4 className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">{children}</h4>
);

/** Learn = how to use this node in SeeC (its fields, the C it writes). Theory = the C concept itself. */
export function LearnTab({ level }: { level: TutorialLevel }) {
  return (
    <div className="space-y-3 text-xs text-zinc-300">
      <p className="leading-snug">{level.description}</p>
      {level.learningObjectives.length > 0 && (
        <div>
          <Heading>You will learn to</Heading>
          <ul className="list-disc space-y-1 pl-4">{level.learningObjectives.map(o => <li key={o}>{o}</li>)}</ul>
        </div>
      )}
      {level.fields.length > 0 && (
        <div>
          <Heading>Fields on the {level.displayName} node</Heading>
          <dl className="space-y-1.5">
            {level.fields.map(f => (
              <div key={f.key}>
                <dt className="font-semibold text-zinc-100">{f.label}</dt>
                {f.helpText && <dd className="text-zinc-400">{f.helpText}</dd>}
              </div>
            ))}
          </dl>
        </div>
      )}
      {level.cCodeTemplate.exampleOutput.trim() && (
        <div>
          <Heading>The C this node writes</Heading>
          <pre className="overflow-x-auto rounded-md bg-zinc-950 p-2 font-mono text-[11px] text-emerald-400">{level.cCodeTemplate.exampleOutput.trimEnd()}</pre>
        </div>
      )}
      {level.commonMistakes.length > 0 && (
        <div>
          <Heading>Common mistakes</Heading>
          <ul className="list-disc space-y-1 pl-4">{level.commonMistakes.map(m => <li key={m}>{m}</li>)}</ul>
        </div>
      )}
    </div>
  );
}

/** The C concept behind the level, from the bundled src/data/theory.json (instant, no request). */
export function TheoryTab({ level }: { level: TutorialLevel }) {
  const theory = React.useMemo(() => getTheory(level), [level]);
  const fromW3 = theory.source === 'live' || theory.source === 'cache';
  return (
    <div className="space-y-2">
      <p className="text-[10px] text-zinc-500">
        {fromW3 ? 'The C concept, adapted from W3Schools' : "SeeC's own summary (run npm run generate-docs to add the full theory)."}
      </p>
      <div className={MARKDOWN_CLASSES}><Markdown>{theory.markdown}</Markdown></div>
      <a
        href={theory.url}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400 hover:underline"
      >
        Read {theory.title} on W3Schools <ExternalLink size={12} />
      </a>
    </div>
  );
}
