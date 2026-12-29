function renderInline(text, keyPrefix = 'in') {
  const str = String(text || '');
  const tokens = [];
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\n]+\*)/g;
  let lastIndex = 0;
  let match;
  let idx = 0;

  while ((match = pattern.exec(str)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(str.slice(lastIndex, match.index));
    }
    const raw = match[0];
    if (raw.startsWith('`') && raw.endsWith('`')) {
      tokens.push(
        <code
          key={`${keyPrefix}-${idx++}`}
          className="rounded border border-slate-200 bg-slate-100 px-1 py-0.5 font-mono text-[11px] font-medium text-[#172B4D] break-all"
        >
          {raw.slice(1, -1)}
        </code>
      );
    } else if (raw.startsWith('**') && raw.endsWith('**')) {
      tokens.push(
        <strong
          key={`${keyPrefix}-${idx++}`}
          className="font-semibold text-slate-900"
        >
          {renderInline(raw.slice(2, -2), `${keyPrefix}-b${idx}`)}
        </strong>
      );
    } else if (raw.startsWith('*') && raw.endsWith('*')) {
      tokens.push(
        <em key={`${keyPrefix}-${idx++}`} className="italic text-slate-700">
          {raw.slice(1, -1)}
        </em>
      );
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < str.length) {
    tokens.push(str.slice(lastIndex));
  }

  return tokens.length > 0 ? tokens : str;
}

function parseTableBlock(lines, startIdx) {
  const tableLines = [];
  let i = startIdx;
  while (i < lines.length && lines[i].trim().startsWith('|')) {
    tableLines.push(lines[i].trim());
    i += 1;
  }
  if (tableLines.length < 2) return null;

  const parseRow = (row) =>
    row
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((cell) => cell.trim());

  const headers = parseRow(tableLines[0]);
  const isSeparator = tableLines[1].replace(/[|\s:-]/g, '').length === 0;
  const bodyRows = tableLines.slice(isSeparator ? 2 : 1).map(parseRow);

  return { headers, bodyRows, nextIndex: i };
}

function renderTextSegment(segment, segKey) {
  const lines = segment.split(/\r?\n/);
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    if (/^---+$|^\*\*\*+$/.test(trimmed)) {
      blocks.push(<hr key={`${segKey}-hr-${i}`} className="my-2 border-[#E2E8F0]" />);
      i += 1;
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2];
      blocks.push(
        <div
          key={`${segKey}-h-${i}`}
          className={`font-semibold text-slate-900 ${
            level <= 2
              ? 'mt-2.5 border-b border-[#E2E8F0] pb-1 text-[12px]'
              : 'mt-2 text-xs'
          }`}
        >
          {renderInline(text, `${segKey}-hi-${i}`)}
        </div>
      );
      i += 1;
      continue;
    }

    if (trimmed.startsWith('|')) {
      const parsedTable = parseTableBlock(lines, i);
      if (parsedTable) {
        blocks.push(
          <div
            key={`${segKey}-tbl-${i}`}
            className="my-1.5 overflow-x-auto rounded border border-[#E2E8F0]"
          >
            <table className="w-full border-collapse text-left text-[11px]">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  {parsedTable.headers.map((h, hIdx) => (
                    <th key={hIdx} className="border-b border-[#E2E8F0] px-2 py-1 font-semibold">
                      {renderInline(h, `${segKey}-th-${i}-${hIdx}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {parsedTable.bodyRows.map((row, rIdx) => (
                  <tr key={rIdx} className="bg-white">
                    {row.map((cell, cIdx) => (
                      <td key={cIdx} className="px-2 py-1 text-slate-700">
                        {renderInline(cell, `${segKey}-td-${i}-${rIdx}-${cIdx}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
        i = parsedTable.nextIndex;
        continue;
      }
    }

    if (/^[-*•]\s+/.test(trimmed)) {
      const items = [];
      const start = i;
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul key={`${segKey}-ul-${start}`} className="space-y-1 pl-1">
          {items.map((item, itemIdx) => (
            <li key={itemIdx} className="flex items-start gap-2 leading-relaxed text-slate-700">
              <span
                className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#2563EB]"
                aria-hidden="true"
              />
              <span className="min-w-0 flex-1">
                {renderInline(item, `${segKey}-uli-${start}-${itemIdx}`)}
              </span>
            </li>
          ))}
        </ul>
      );
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const items = [];
      const start = i;
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ol key={`${segKey}-ol-${start}`} className="list-decimal space-y-1 pl-4 text-slate-700">
          {items.map((item, itemIdx) => (
            <li key={itemIdx} className="leading-relaxed">
              {renderInline(item, `${segKey}-oli-${start}-${itemIdx}`)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    const paraLines = [];
    const start = i;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,4}\s+|[-*•]\s+|\d+\.\s+|\||---+$|\*\*\*+$)/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    blocks.push(
      <p key={`${segKey}-p-${start}`} className="leading-relaxed text-slate-700">
        {renderInline(paraLines.join(' '), `${segKey}-pi-${start}`)}
      </p>
    );
  }

  return blocks;
}

export default function FormattedAiMessage({ content }) {
  const raw = String(content || '');
  const parts = raw.split(/(```[\s\S]*?```)/g);

  return (
    <div className="space-y-2 text-xs text-slate-700">
      {parts.map((part, idx) => {
        if (!part) return null;
        if (part.startsWith('```') && part.endsWith('```')) {
          const inner = part.slice(3, -3).replace(/^\w+\r?\n/, '');
          return (
            <pre
              key={`code-${idx}`}
              className="overflow-x-auto rounded border border-slate-700 bg-[#0F172A] px-2.5 py-2 font-mono text-[11px] leading-relaxed text-slate-100"
            >
              <code>{inner.trim()}</code>
            </pre>
          );
        }
        return <div key={`seg-${idx}`} className="space-y-2">{renderTextSegment(part, `seg-${idx}`)}</div>;
      })}
    </div>
  );
}
