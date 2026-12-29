import { ChevronDown } from 'lucide-react';

export default function FilterDropdown({
  id,
  label,
  value,
  onChange,
  options = [],
  placeholder,
  className = '',
}) {
  return (
    <div className={`flex flex-col gap-1 ${className}`}>
      {label && (
        <label
          htmlFor={id}
          className="text-xs font-medium text-slate-600"
        >
          {label}
        </label>
      )}
      <div className="relative">
        <select
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="h-8.5 w-full appearance-none rounded border border-[#E2E8F0] bg-white pr-8 pl-3 text-sm text-slate-800 focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB] focus:outline-none"
        >
          {placeholder && <option value="">{placeholder}</option>}
          {options.map((opt) => {
            const optValue = typeof opt === 'string' ? opt : opt.value;
            const optLabel = typeof opt === 'string' ? opt : opt.label;
            return (
              <option key={optValue} value={optValue}>
                {optLabel}
              </option>
            );
          })}
        </select>
        <ChevronDown
          className="pointer-events-none absolute top-1/2 right-2.5 h-4 w-4 -translate-y-1/2 text-slate-400"
          aria-hidden="true"
        />
      </div>
    </div>
  );
}
