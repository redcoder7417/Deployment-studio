import { useMemo } from 'react';
import { ChevronDown } from 'lucide-react';
import {
  FULL_METADATA_CATALOG,
  groupMetadataTypesByCategory,
} from '../../utils/metadataCatalog';

export default function CategorizedMetadataSelect({
  id,
  label,
  value,
  onChange,
  types = FULL_METADATA_CATALOG,
  extraTopOptions = [],
  placeholder,
  disabled = false,
  className = '',
}) {
  const grouped = useMemo(
    () => groupMetadataTypesByCategory(types.length > 0 ? types : FULL_METADATA_CATALOG),
    [types]
  );

  return (
    <div className={`flex flex-col gap-1 ${className}`}>
      {label && (
        <label htmlFor={id} className="text-xs font-medium text-slate-600">
          {label}
        </label>
      )}
      <div className="relative">
        <select
          id={id}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          className="h-8.5 w-full appearance-none rounded border border-[#E2E8F0] bg-white pr-8 pl-3 text-sm text-slate-800 focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB] focus:outline-none disabled:bg-slate-50 disabled:text-slate-400"
        >
          {placeholder && <option value="">{placeholder}</option>}
          {extraTopOptions.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
          {grouped.map((group) => (
            <optgroup key={group.category} label={group.category}>
              {group.items.map((item) => {
                const isSupported = item.supported !== false;
                return (
                  <option
                    key={item.name}
                    value={item.name}
                    disabled={!isSupported}
                  >
                    {item.label} ({item.name})
                    {!isSupported ? ' — Unsupported' : ''}
                  </option>
                );
              })}
            </optgroup>
          ))}
        </select>
        <ChevronDown
          className="pointer-events-none absolute top-1/2 right-2.5 h-4 w-4 -translate-y-1/2 text-slate-400"
          aria-hidden="true"
        />
      </div>
    </div>
  );
}
