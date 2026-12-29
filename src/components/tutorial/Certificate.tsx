/** The certificate for finishing every tutorial level: type a name, download it as a picture. */
import React from 'react';
import { createPortal } from 'react-dom';
import { Award, Download, X } from 'lucide-react';
import { downloadBlob } from '../../lib/download';
import { readText, writeText } from '../../lib/storage';
import { levelXp } from '../../services/tutorApi';
import { useTutorial } from './TutorialContext';

const NAME_KEY = 'seec_certificate_name';
const MAX_NAME = 60;
// A4 on its side, at 150 dots per inch.
const WIDTH = 1754;
const HEIGHT = 1240;
const SERIF = 'Georgia, "Times New Roman", serif';
const SANS = 'Inter, system-ui, sans-serif';

interface CertificateText { name: string; levels: number; xp: string; date: string }

function draw(canvas: HTMLCanvasElement, { name, levels, xp, date }: CertificateText) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const middle = WIDTH / 2;
  /** One centred line, made smaller when it would be wider than `maxWidth`. */
  const write = (text: string, y: number, size: number, color: string, { font = SANS, style = '', maxWidth = 1300 } = {}) => {
    ctx.font = `${style} ${size}px ${font}`;
    const width = ctx.measureText(text).width;
    if (width > maxWidth) ctx.font = `${style} ${Math.floor((size * maxWidth) / width)}px ${font}`;
    ctx.fillStyle = color;
    ctx.fillText(text, middle, y);
  };
  const line = (y: number, half: number, color: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(middle - half, y, half * 2, 3);
  };

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.strokeStyle = '#059669';
  ctx.lineWidth = 14;
  ctx.strokeRect(45, 45, WIDTH - 90, HEIGHT - 90);
  ctx.lineWidth = 3;
  ctx.strokeRect(70, 70, WIDTH - 140, HEIGHT - 140);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  write('SeeC', 215, 62, '#059669', { style: 'bold' });
  write('Certificate of Completion', 345, 92, '#18211f', { font: SERIF });
  write('This certifies that', 470, 36, '#5c6b64');
  write(name || 'Your name', 605, 96, name ? '#18211f' : '#b6c2bb', { font: SERIF, style: 'italic' });
  line(645, 480, '#ccd7d0');
  write(`has completed all ${levels} levels of the SeeC tutorial`, 735, 40, '#26332e');
  write('and learned the basics of programming in C.', 792, 40, '#26332e');
  write(`${xp} XP earned`, 905, 38, '#059669', { style: 'bold' });
  write(date, 1050, 34, '#26332e');
  line(1070, 190, '#ccd7d0');
  write('Date completed', 1108, 26, '#5c6b64');
}

export function CertificateDialog({ onClose }: { onClose: () => void }) {
  const { levels, progress, totalXp } = useTutorial();
  const [name, setName] = React.useState(() => readText(NAME_KEY) ?? '');
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const cleanName = name.trim();

  const text = React.useMemo<CertificateText>(() => {
    // The day the last level was finished, not today's.
    const finished = levels.map(level => progress.levels[level.id]?.completedAt ?? '').sort().at(-1);
    return {
      name: cleanName,
      levels: levels.length,
      xp: `${totalXp} of ${levels.reduce((sum, level) => sum + levelXp(level), 0)}`,
      date: (finished ? new Date(finished) : new Date()).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }),
    };
  }, [cleanName, levels, progress, totalXp]);
  React.useEffect(() => { if (canvasRef.current) draw(canvasRef.current, text); }, [text]);

  React.useEffect(() => {
    // First, so Escape closes only the certificate and not the level list under it.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  const download = (event: React.FormEvent) => {
    event.preventDefault();
    if (!cleanName) return;
    writeText(NAME_KEY, cleanName);
    canvasRef.current?.toBlob(blob => { if (blob) downloadBlob(blob, 'SeeC-certificate.png'); }, 'image/png');
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="certificate-title"
        className="seec-tutorial flex max-h-full w-full max-w-2xl flex-col gap-4 overflow-y-auto rounded-2xl border border-zinc-700 bg-zinc-900 p-5 text-zinc-100 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <h2 id="certificate-title" className="flex items-center gap-2 text-lg font-bold"><Award size={20} className="text-amber-400" /> Your certificate</h2>
          <button type="button" onClick={onClose} aria-label="Close certificate" className="rounded-md p-1.5 text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100">
            <X size={18} />
          </button>
        </div>
        <canvas
          ref={canvasRef}
          width={WIDTH}
          height={HEIGHT}
          role="img"
          aria-label={`Certificate of completion for ${cleanName || 'you'}: all ${text.levels} levels, ${text.xp} XP, ${text.date}`}
          className="h-auto w-full rounded-lg border border-zinc-700"
        />
        <form onSubmit={download} className="flex flex-wrap items-end gap-3">
          <label className="min-w-[12rem] flex-1 text-xs text-zinc-400">
            Name on the certificate
            <input
              type="text"
              value={name}
              onChange={event => setName(event.target.value)}
              maxLength={MAX_NAME}
              autoFocus
              autoComplete="name"
              className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-emerald-500"
            />
          </label>
          <button
            type="submit"
            disabled={!cleanName}
            className="flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Download size={16} /> Download PNG
          </button>
        </form>
      </section>
    </div>,
    document.body,
  );
}
