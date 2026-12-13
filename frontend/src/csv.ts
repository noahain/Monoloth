import { extOfPath } from './file-icons';

export const CSV_PREVIEW_ROW_LIMIT = 1000;

export function delimiterForPath(path: string): string {
  return extOfPath(path) === 'tsv' ? '\t' : ',';
}

export function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let fieldStarted = false;
  let rowStarted = false;

  const endField = (): void => {
    row.push(field);
    field = '';
    fieldStarted = false;
  };

  const endRow = (): void => {
    if (!rowStarted && row.length === 0 && field === '') return;
    endField();
    rows.push(row);
    row = [];
    rowStarted = false;
  };

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] ?? '';

    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"' && !fieldStarted) {
      inQuotes = true;
      fieldStarted = true;
      rowStarted = true;
    } else if (char === delimiter) {
      rowStarted = true;
      endField();
    } else if (char === '\r') {
      if (text[index + 1] === '\n') index += 1;
      endRow();
    } else if (char === '\n') {
      endRow();
    } else {
      field += char;
      fieldStarted = true;
      rowStarted = true;
    }
  }

  if (inQuotes || fieldStarted || row.length > 0) endRow();
  return rows;
}

export function createCsvTable(rows: string[][], totalRows: number): HTMLTableElement {
  const table = document.createElement('table');
  const [head, ...body] = rows;

  if (head) {
    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    for (const cell of head) {
      const th = document.createElement('th');
      th.textContent = cell;
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);
    table.appendChild(thead);
  }

  if (body.length > 0) {
    const tbody = document.createElement('tbody');
    for (const row of body) {
      const tr = document.createElement('tr');
      for (const cell of row) {
        const td = document.createElement('td');
        td.textContent = cell;
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
  }

  if (totalRows > rows.length) {
    const tfoot = document.createElement('tfoot');
    const noteRow = document.createElement('tr');
    const note = document.createElement('td');
    const columns = Math.max(1, ...rows.map((row) => row.length));
    note.colSpan = columns;
    note.textContent = `Showing first ${rows.length.toLocaleString()} of ${totalRows.toLocaleString()} rows`;
    noteRow.appendChild(note);
    tfoot.appendChild(noteRow);
    table.appendChild(tfoot);
  }

  return table;
}
