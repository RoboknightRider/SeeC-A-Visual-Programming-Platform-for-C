import type { ReactNode } from 'react';
import { Cpu, Globe } from 'lucide-react';
import { cn } from '../../lib/utils';
import type { AIProvider } from '../../services/codingAgent';

interface ProviderSwitchProps {
  provider: AIProvider;
  onChange: (provider: AIProvider) => void;
  onlineAvailable: boolean;
}

export function ProviderSwitch({ provider, onChange, onlineAvailable }: ProviderSwitchProps) {
  const option = (value: AIProvider, icon: ReactNode, label: string, disabled = false) => (
    <label
      className={cn(
        "flex items-center gap-1 px-2.5 py-1 rounded-md cursor-pointer transition-all select-none",
        provider === value
          ? "bg-zinc-800 text-white font-medium shadow-sm"
          : "text-zinc-400 hover:text-zinc-200"
      )}
    >
      <input
        type="radio"
        name="aiProvider"
        value={value}
        checked={provider === value}
        onChange={() => onChange(value)}
        disabled={disabled}
        className="sr-only"
      />
      {icon}
      <span>{label}</span>
    </label>
  );

  return (
    <div className="flex items-center bg-zinc-950 p-1 rounded-lg border border-zinc-800 text-[11px]">
      {option('gemini', <Globe className="w-3 h-3 text-emerald-400 shrink-0" />,
        onlineAvailable ? 'Online AI' : 'Online AI (Unavailable)', !onlineAvailable)}
      {option('local', <Cpu className="w-3 h-3 text-amber-400 shrink-0" />, 'Offline AI')}
    </div>
  );
}
