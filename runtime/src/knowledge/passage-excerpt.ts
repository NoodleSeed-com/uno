/** Adapted for Uno's Node TypeScript runtime. */
const MAX_EXCERPT_CHARS = 2000;
import { tokenize } from './tokenize.ts';

const OMITTED = '[…]';
function tableSeparator(line: string): boolean {
  const cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|');
  return cells.length > 0 && cells.every((cell) => /^\s*:?-+:?\s*$/.test(cell));
}

type Block = { kind: 'heading' | 'paragraph' | 'table'; start: number; end: number };
function blocks(text: string): Block[] {
  const lines = [...text.matchAll(/[^\r\n]*(?:\r?\n|$)/g)].filter((line) => line[0]);
  const result: Block[] = [];
  let paragraph: Block | undefined;
  const flush = () => {
    if (paragraph) result.push(paragraph);
    paragraph = undefined;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const value = line[0].replace(/\r?\n$/, '');
    if (!value.trim()) {
      flush();
      continue;
    }
    if (/^#{1,6} /.test(value)) {
      flush();
      result.push({ kind: 'heading', start: line.index, end: line.index + value.length });
      continue;
    }
    if (value.includes('|') && tableSeparator(lines[i + 1]?.[0] ?? '')) {
      flush();
      const block: Block = { kind: 'table', start: line.index, end: line.index + value.length };
      i++;
      // The header, separator and every row are indivisible evidence units.
      for (; i < lines.length; i++) {
        const row = lines[i];
        if (!row || (i > 0 && !row[0].includes('|') && !tableSeparator(row[0]))) {
          i--;
          break;
        }
        block.end = row.index + row[0].replace(/\r?\n$/, '').length;
      }
      result.push(block);
      continue;
    }
    if (!paragraph)
      paragraph = { kind: 'paragraph', start: line.index, end: line.index + value.length };
    else paragraph.end = line.index + value.length;
  }
  flush();
  return result;
}

type Candidate = {
  text: string;
  coverage: number;
  contextCoverage: number;
  density: number;
  offset: number;
};

/** Shift inward rather than slicing a UTF-16 surrogate pair. */
function boundary(text: string, index: number): number {
  const code = text.charCodeAt(index);
  return code >= 0xdc00 && code <= 0xdfff ? index + 1 : index;
}

/**
 * Bounded lexical evidence selection, not a second index. Candidates retain original text;
 * only their tokens are normalized. Work is linear in document length for a fixed budget.
 */
export function selectPassageExcerpt(
  text: string,
  query: string,
  maxChars = MAX_EXCERPT_CHARS,
): string {
  const max = Math.min(MAX_EXCERPT_CHARS, Math.max(0, Math.floor(maxChars)));
  if (!Number.isFinite(max) || max === 0) return '';
  if (text.length <= max) return text;
  if (max < OMITTED.length) return '…'.slice(0, max);
  const terms = new Set(tokenize(query));
  let best: Candidate | undefined;
  let heading = '';
  let ancestors: { level: number; text: string }[] = [];

  const consider = (value: string, offset: number, scoreText = value, contextText = '') => {
    if (!value || value.length > max) return;
    const tokens = tokenize(scoreText);
    const matches = tokens.filter((token) => terms.has(token));
    const candidate = {
      text: value,
      coverage: new Set(matches).size,
      contextCoverage: new Set([
        ...matches,
        ...tokenize(contextText).filter((token) => terms.has(token)),
      ]).size,
      density: matches.length / Math.max(tokens.length, 1),
      offset,
    };
    if (
      !best ||
      candidate.coverage > best.coverage ||
      (candidate.coverage === best.coverage && candidate.contextCoverage > best.contextCoverage) ||
      (candidate.coverage === best.coverage &&
        candidate.contextCoverage === best.contextCoverage &&
        candidate.density > best.density) ||
      (candidate.coverage === best.coverage &&
        candidate.contextCoverage === best.contextCoverage &&
        candidate.density === best.density &&
        offset < best.offset)
    ) {
      best = candidate;
    }
  };

  // Mark all omitted source boundaries. Heading context is optional and consumes the same
  // budget as the body. Never replace a fitting body with a heading-only candidate.
  const context = (bodyLength: number) =>
    heading && heading.length + 2 + bodyLength + 2 * (OMITTED.length + 1) <= max
      ? `${heading}\n\n`
      : '';
  const render = (body: string, offset: number, end: number, prefix = '') =>
    `${offset > 0 ? `${OMITTED}\n` : ''}${prefix}${body}${end < text.length ? `\n${OMITTED}` : ''}`;

  const sections = blocks(text);
  const hasBody = sections.some((block) => block.kind !== 'heading');
  for (let blockIndex = 0; blockIndex < sections.length; blockIndex++) {
    const block = sections[blockIndex];
    if (!block) continue;
    if (block.kind === 'heading' && hasBody) {
      const value = text.slice(block.start, block.end);
      const level = value.indexOf(' ');
      ancestors = ancestors.filter((item) => item.level < level);
      ancestors.push({ level, text: value });
      heading = ancestors.map((item) => item.text).join('\n');
      continue;
    }
    const offset = block.start;
    let end = block.end;
    let body = text.slice(offset, end);
    const bodyBudget = max - 2 * (OMITTED.length + 1);
    if (bodyBudget <= 0) continue;
    // Keep adjacent fitting paragraphs together. Do not additionally score a shorter
    // qualification-only candidate that can outrank the complete policy on density.
    if (block.kind === 'paragraph' && body.length <= bodyBudget) {
      while (sections[blockIndex + 1]?.kind === 'paragraph') {
        const next = sections[blockIndex + 1];
        if (!next || next.end - offset > bodyBudget) break;
        end = next.end;
        blockIndex++;
      }
      body = text.slice(offset, end);
    }
    // Complete fitting evidence takes priority over optional heading context.
    const prefix = context(body.length <= bodyBudget ? body.length : Math.floor(max / 2));
    const budget = bodyBudget - prefix.length;
    if (body.length <= budget) {
      consider(render(body, offset, end, prefix), offset, body, prefix);
      continue;
    }

    const lines = body.split(/\r?\n/);
    if (block.kind === 'table') {
      const header = `${lines[0]}\n${lines[1]}\n`;
      let rowOffset = offset + header.length;
      for (let i = 2; i < lines.length; i++) {
        const row = lines[i] ?? '';
        if (header.length + row.length > budget) {
          // Score the original row but expose no misleading partial cells.
          const omission = header.length + OMITTED.length <= budget ? header + OMITTED : OMITTED;
          consider(
            render(omission, rowOffset, text.length - 1, prefix),
            rowOffset,
            header + row,
            prefix,
          );
        } else {
          let rows = row;
          for (let j = i + 1; j < lines.length; j++) {
            const next = lines[j] ?? '';
            if (header.length + rows.length + 1 + next.length > budget) break;
            rows += `\n${next}`;
          }
          const gap = i > 2 ? `${OMITTED}\n` : '';
          // A marker outside the table identifies omitted rows; do not insert a fake cell.
          const tablePrefix =
            gap.length + prefix.length + header.length + rows.length + 8 <= max
              ? prefix + gap
              : prefix;
          consider(
            render(header + rows, rowOffset, rowOffset + rows.length, tablePrefix),
            rowOffset,
            header + rows,
            prefix,
          );
        }
        rowOffset += row.length + 1;
      }
      continue;
    }

    // Half-overlapping bounded windows ensure a term near a cut also has a centered
    // candidate. Prefer sentence/line boundaries within each window, never normalized offsets.
    const step = Math.max(1, Math.floor(budget / 2));
    for (let start = 0; start < body.length; start += step) {
      let from = boundary(body, start);
      let end = Math.min(body.length, from + budget);
      if (end < body.length && boundary(body, end) !== end) end--;
      const window = body.slice(from, end);
      if (start > 0) {
        const first = /[.!?。！？]\s+|\n/u.exec(window);
        if (first && first.index < budget / 4) from += first.index + first[0].length;
      }
      if (end < body.length) {
        const endings = [...body.slice(from, end).matchAll(/[.!?。！？](?=\s)|\n/gu)];
        const last = endings.at(-1);
        if (last && last.index > (end - from) * 0.75) end = from + last.index + 1;
      }
      consider(
        render(body.slice(from, end), offset + from, offset + end, prefix),
        offset + from,
        body.slice(from, end),
        prefix,
      );
      if (end === body.length) break;
    }
  }
  // Empty/whitespace-only sources and headings too large to carry are still bounded.
  return best?.text ?? OMITTED;
}
