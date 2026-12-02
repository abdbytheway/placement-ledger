'use strict';

const spreadsheetNS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const officeRel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packageRel = 'http://schemas.openxmlformats.org/package/2006/relationships';
const xlsxType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function xlsxEscape(value) {
  return String(value).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '')
    .replace(/[&<>"]/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;'})[char]);
}

function sheetName(name, used) {
  const base = name.replace(/[\\/?*:[\]\x00-\x1f]/g, ' ').trim().replace(/^'+|'+$/g, '').trim() || 'Campaign';
  let candidate = '';
  for (let index = 1; !candidate || used.has(candidate.toLowerCase()); index++) {
    const suffix = index === 1 ? '' : ' (' + index + ')';
    let prefix = base.slice(0, 31 - suffix.length).replace(/[\uD800-\uDBFF]$/, '');
    prefix = prefix.replace(/[\s']+$/, '') || 'Campaign';
    candidate = prefix + suffix;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function excelCell(cell, index) {
  const [value, style = 0] = cell;
  const options = style ? ' s="' + style + '"' : '';
  const column = String.fromCharCode(65 + index);
  if (value == null || value === '') return '';
  if (typeof value === 'number' && Number.isFinite(value)) {
    return '<c r="' + column + '"'+options+'><v>' + value + '</v></c>';
  }
  return '<c r="' + column + '"' + options + ' t="inlineStr"><is><t xml:space="preserve">' +
    xlsxEscape(value) + '</t></is></c>';
}
function portfolioWorksheet(product, campaign) {
  const columns = [...performance, ...metrics, notesColumn];
  const rows = [];
  const add = cells => {
    const number = rows.length + 1;
    const content = cells.map((cell, index) => excelCell(cell, index).replace(/^<c r="([A-Z])"/, '<c r="$1' + number + '"')).join('');
    rows.push('<row r="' + number + '">' + content + '</row>');
  };
  add([[product.name, 1]]);
  add([[campaign?.name ?? 'No campaigns', 1]]);
  for (const week of (campaign?.weeks ?? []).slice().sort((a, b) => a.start.localeCompare(b.start))) {
    add([]);
    add([[dateRange(week), 1]]);
    add([['Placement name', 2], ...columns.map(([, label]) => [label, 2])]);
    placements.forEach((placement, index) => {
      const row = week.rows[index];
      const derived = performanceValues(row);
      add([[placement], ...columns.map(([id]) => {
        if (id === 'adjustmentNote') return [row[id], 4];
        const value = Object.hasOwn(derived, id) ? derived[id] :
          (row[id] == null || row[id] === '' ? null : Number(row[id]));
        return reportPercent.has(id) && Number.isFinite(value) ? [value / 100, 3] : [value];
      })]);
    });
  }
  if (campaign && !campaign.weeks.length) add([['No recorded weeks']]);
  return '<worksheet xmlns="' + spreadsheetNS + '"><cols><col min="1" max="1" width="31" customWidth="1"/>' +
    columns.map(([id, label], i) => '<col min="' + (i + 2) + '" max="' + (i + 2) + '" width="' +
      (id === 'adjustmentNote' ? 50 : Math.max(13, label.length + 3)) + '" customWidth="1"/>').join('') +
    '</cols><sheetData>' + rows.join('') + '</sheetData></worksheet>';
}

function xlsxParts(product) {
  const campaigns = product.campaigns.length ? product.campaigns : [null];
  const used = new Set(['history']);
  const names = campaigns.map(campaign => sheetName(campaign?.name ?? 'Portfolio', used));
  const rel = (id, type, target) => '<Relationship Id="rId'+id+'" Type="'+officeRel+'/'+type+'" Target="'+target+'"/>';
  return {
    '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="'+xlsxType+'.main+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      names.map((_, i) => '<Override PartName="/xl/worksheets/sheet'+(i+1)+'.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') + '</Types>',
    '_rels/.rels': '<Relationships xmlns="'+packageRel+'">'+rel(1,'officeDocument','xl/workbook.xml')+'</Relationships>',
    'xl/workbook.xml': '<workbook xmlns="'+spreadsheetNS+'" xmlns:r="'+officeRel+'"><sheets>' +
      names.map((name, i) => '<sheet name="'+xlsxEscape(name)+'" sheetId="'+(i+1)+'" r:id="rId'+(i+1)+'"/>').join('') + '</sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships xmlns="'+packageRel+'">' +
      names.map((_, i) => rel(i+1,'worksheet','worksheets/sheet'+(i+1)+'.xml')).join('') + rel(names.length+1,'styles','styles.xml') + '</Relationships>',
    'xl/styles.xml': '<styleSheet xmlns="'+spreadsheetNS+'"><numFmts count="1"><numFmt numFmtId="164" formatCode="0.###%"/></numFmts>' +
      '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
      '<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
      '<fill><patternFill patternType="solid"><fgColor rgb="FFC7F2A5"/><bgColor indexed="64"/></patternFill></fill>' +
      '<fill><patternFill patternType="solid"><fgColor rgb="FFE8F2EB"/><bgColor indexed="64"/></patternFill></fill></fills>' +
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
      '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFill="1"/>' +
      '<xf numFmtId="0" fontId="1" fillId="3" borderId="0" xfId="0" applyFill="1"/>' +
      '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1"/></xf></cellXfs>' +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
    ...Object.fromEntries(campaigns.map((campaign, i) => ['xl/worksheets/sheet'+(i+1)+'.xml', portfolioWorksheet(product,campaign)]))
  };
}

function xlsxZip(parts) {
  const encoder = new TextEncoder();
  const local = [];
  const directory = [];
  let offset = 0;
  let centralSize = 0;
  for (const [path, content] of Object.entries(parts)) {
    const name = encoder.encode(path);
    const bytes = encoder.encode('<?xml version="1.0" encoding="UTF-8"?>' + content);
    let crc = -1;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    crc = ~crc;
    const entry = new DataView(new ArrayBuffer(30));
    entry.setUint32(0, 0x04034b50, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(12, 33, true);
    entry.setUint32(14, crc, true);
    entry.setUint32(18, bytes.length, true);
    entry.setUint32(22, bytes.length, true);
    entry.setUint16(26, name.length, true);
    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    new Uint8Array(central.buffer, 6, 26).set(new Uint8Array(entry.buffer, 4, 26));
    central.setUint32(42, offset, true);
    local.push(entry.buffer, name, bytes);
    directory.push(central.buffer, name);
    offset += 30 + name.length + bytes.length;
    centralSize += 46 + name.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  const count = directory.length / 2;
  if (count > 65535) throw new Error('Too many campaigns for one workbook.');
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, count, true);
  end.setUint16(10, count, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...local, ...directory, end.buffer], {type:xlsxType});
}

function downloadWorkbook(product) {
  const status = byId('status');
  try {
    const url = URL.createObjectURL(xlsxZip(xlsxParts(product)));
    const link = element('a');
    link.href = url;
    link.download = (product.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').trim() || 'portfolio') + '-weekly-campaigns.xlsx';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    status.textContent = 'Portfolio Excel download started.';
  } catch (error) {
    console.error('Portfolio Excel export failed', error);
    status.textContent = 'Could not create the portfolio Excel file.';
  }
}
