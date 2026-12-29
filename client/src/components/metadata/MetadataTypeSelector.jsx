import {
  CORE_METADATA_NAMES,
  FULL_METADATA_CATALOG,
} from '../../utils/metadataCatalog';
import CategorizedMetadataSelect from './CategorizedMetadataSelect';

export const DEFAULT_METADATA_CATEGORIES = FULL_METADATA_CATALOG;

const CORE_SET = new Set(CORE_METADATA_NAMES);

export default function MetadataTypeSelector({
  types = [],
  selectedType,
  onSelectType,
  countsByType = {},
  disabled = false,
}) {
  const effectiveTypes = types.length > 0 ? types : FULL_METADATA_CATALOG;

  const pinnedTabs = effectiveTypes.filter(
    (t) => t.isCore || CORE_SET.has(t.name)
  );

  // If the user picked a non-core type from the full dropdown, pin it visibly too
  const selectedIsPinned = pinnedTabs.some((t) => t.name === selectedType);
  const selectedItem = effectiveTypes.find((t) => t.name === selectedType);
  const visibleTabs =
    !selectedIsPinned && selectedItem
      ? [...pinnedTabs, selectedItem]
      : pinnedTabs;

  return (
    <div className="space-y-2.5">
      <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
        <div
          role="tablist"
          aria-label="Core metadata categories"
          className="inline-flex flex-wrap items-center gap-1.5 rounded-[14px] border border-[#C3C6D7]/60 bg-[#F3F3FE]/85 p-1.5 backdrop-blur-md"
        >
          {visibleTabs.map((typeItem) => {
            const isSelected = selectedType === typeItem.name;
            const isSupported =
              typeItem.name === 'CustomField' ? true : typeItem.supported !== false;
            const count = countsByType[typeItem.name];

            return (
              <button
                key={typeItem.name}
                type="button"
                role="tab"
                aria-selected={isSelected}
                disabled={disabled || !isSupported}
                title={
                  !isSupported
                    ? `${typeItem.label} is not supported or accessible in this organization`
                    : `${typeItem.label} (${typeItem.name})`
                }
                onClick={() => onSelectType(typeItem.name)}
                className={`inline-flex min-h-[38px] items-center gap-2 rounded-[10px] px-3.5 py-1.5 text-xs font-semibold transition-all duration-150 active:scale-95 ${
                  !isSupported
                    ? 'cursor-not-allowed text-[#737686]/60 opacity-60'
                    : isSelected
                      ? 'bg-[#004AC6] text-white shadow-md shadow-[#2563EB]/30 ring-1 ring-[#2563EB]/40'
                      : 'text-[#434655] hover:bg-white/80 hover:text-[#191B23]'
                }`}
              >
                <span>{typeItem.label}</span>
                {typeof count === 'number' && (
                  <span
                    className={`rounded px-1.5 py-0.2 text-[11px] tabular-nums ${
                      isSelected
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <CategorizedMetadataSelect
          id="all-metadata-types-select"
          value={selectedType}
          onChange={onSelectType}
          types={effectiveTypes}
          disabled={disabled}
          className="w-full shrink-0 lg:w-72"
        />
      </div>
    </div>
  );
}
