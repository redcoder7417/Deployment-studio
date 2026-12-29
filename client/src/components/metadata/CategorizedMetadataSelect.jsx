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
        <label htmlFor={id} className="text-[12px] font-semibold uppercase tracking-wider text-[#434655]">
          {label}
        </label>
      )}
      <div className="relative">
        <select
          id={id}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          className="h-11 w-full appearance-none rounded-[12px] border border-[#C3C6D7]/70 bg-[#F3F3FE]/85 pr-9 pl-3.5 text-sm text-[#191B23] transition-colors focus:border-[#004AC6] focus:bg-white focus:ring-2 focus:ring-[#2563EB]/20 focus:outline-none disabled:bg-[#EDEDF9] disabled:text-[#737686]"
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
                const isSupported =
                  item.name === 'CustomField' ? true : item.supported !== false;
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
