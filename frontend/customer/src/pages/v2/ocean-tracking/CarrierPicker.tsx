import { ChevronDown } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { OceanCarrier } from '../../../lib/ocean-tracking-api';
import { buttonClass, fieldClass } from './tracking-ui';

export type CarrierDirectory = {
  readonly data: readonly OceanCarrier[] | undefined;
  readonly pending: boolean;
  readonly error: string | undefined;
  readonly refresh: () => void;
};

export function CarrierDirectoryNotice({ directory }: { readonly directory: CarrierDirectory }) {
  if (directory.pending) return <p role="status" className="text-sm text-slate-600">正在读取船司清单…</p>;
  if (directory.error || !directory.data?.length) return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
      <p role="alert">船司清单暂不可用。{directory.error}</p>
      <button type="button" className={buttonClass} onClick={directory.refresh}>重试读取船司</button>
    </div>
  );
}

export function CarrierPicker({ label, value, carriers, onChange, disabled, invalid, describedBy }: {
  readonly label: string;
  readonly value: string;
  readonly carriers: readonly OceanCarrier[];
  readonly onChange: (code: string) => void;
  readonly disabled?: boolean;
  readonly invalid?: boolean;
  readonly describedBy?: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(-1);
  const activeOption = useRef<HTMLLIElement>(null);
  const visible = open && !disabled;
  const search = query?.trim().toUpperCase() ?? '';
  const options = visible ? carriers.filter(carrier =>
    carrier.code.includes(search) || carrier.name.toUpperCase().includes(search)) : [];
  const highlighted = options[active];

  useEffect(() => {
    activeOption.current?.scrollIntoView({ block: 'nearest' });
  }, [highlighted]);

  function close() {
    setOpen(false);
    setQuery(null);
    setActive(-1);
  }

  function choose(option: OceanCarrier) {
    onChange(option.code);
    close();
  }

  function navigate(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        event.preventDefault();
        const last = (visible ? options.length : carriers.length) - 1;
        setOpen(true);
        if (!visible || active < 0) setActive(event.key === 'ArrowDown' && last >= 0 ? 0 : last);
        else setActive(Math.min(last, Math.max(0, active + (event.key === 'ArrowDown' ? 1 : -1))));
        break;
      }
      case 'Enter':
        if (!visible) return;
        event.preventDefault();
        if (highlighted) choose(highlighted);
        break;
      case 'Escape':
        if (!visible) return;
        event.preventDefault();
        event.stopPropagation();
        close();
        break;
    }
  }

  return (
    <div className="relative min-w-0 space-y-1 text-sm">
      <label htmlFor={id} className="block font-medium">{label}</label>
      <div className="relative">
        <input id={id} role="combobox" type="text" autoComplete="off" autoCorrect="off"
          aria-autocomplete="list" aria-expanded={visible} aria-controls={visible ? `${id}-options` : undefined}
          aria-activedescendant={highlighted ? `${id}-${active}` : undefined} aria-required="true" aria-invalid={invalid}
          aria-describedby={describedBy} disabled={disabled} className={`${fieldClass} min-h-11 pr-9 disabled:bg-slate-50`}
          placeholder="搜索船司名称或代码" value={query ?? value}
          onChange={event => {
            setQuery(event.target.value);
            setOpen(true);
            setActive(0);
            if (value) onChange('');
          }}
          onClick={() => setOpen(true)} onBlur={close} onKeyDown={navigate} />
        <ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-slate-500" aria-hidden="true" />
      </div>
      {visible && (
        <div className="absolute inset-x-0 top-full z-20 max-h-56 overflow-y-auto rounded-lg border border-slate-200 bg-white p-1 shadow-md">
          <ul id={`${id}-options`} role="listbox" aria-label="船司选项">
            {options.map((option, index) => (
              <li key={option.code} id={`${id}-${index}`} role="option" aria-selected={index === active}
                ref={index === active ? activeOption : undefined}
                className={`flex min-h-11 cursor-pointer items-center gap-2 rounded px-2 py-1.5 hover:bg-slate-100 ${index === active ? 'bg-indigo-50 text-indigo-900' : ''}`}
                onMouseDown={event => event.preventDefault()} onClick={() => choose(option)}>
                <span className="shrink-0 font-semibold">{option.code}</span>
                <span className="min-w-0 [overflow-wrap:anywhere]">{option.name}</span>
              </li>
            ))}
          </ul>
          {!options.length && <p role="status" className="px-2 py-2 text-slate-600">没有匹配的船司。</p>}
        </div>
      )}
    </div>
  );
}
