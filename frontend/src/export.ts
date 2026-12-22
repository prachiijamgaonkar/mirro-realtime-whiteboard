import type { Engine, Obj } from './engine';
import { toast } from './ui';

const download = (blob: Blob, name: string) => {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function bounds(objs: Obj[]) {
  const shapes = objs.filter((o) => o.type !== 'connector');
  const pad = 40;
  const x1 = Math.min(...shapes.map((o) => o.x)) - pad, y1 = Math.min(...shapes.map((o) => o.y - (o.type === 'frame' ? 26 : 0))) - pad;
  const x2 = Math.max(...shapes.map((o) => o.x + o.w)) + pad, y2 = Math.max(...shapes.map((o) => o.y + o.h)) + pad;
  return { x1, y1, w: x2 - x1, h: y2 - y1 };
}

export function exportPNG(e: Engine, name = 'board') {
  const objs = e.all(); if (!objs.length) return toast.error('Nothing to export: the board is empty.');
  const b = bounds(objs); const scale = Math.min(2, 8000 / Math.max(b.w, b.h));
  e.renderExport(b, scale).toBlob((blob) => blob && download(blob, `${name}.png`), 'image/png');
}

export function exportPDF(e: Engine, name = 'board') {
  const objs = e.all(); if (!objs.length) return toast.error('Nothing to export: the board is empty.');
  const b = bounds(objs); const scale = Math.min(2, 4000 / Math.max(b.w, b.h));
  const canvas = e.renderExport(b, scale);
  const jpeg = atob(canvas.toDataURL('image/jpeg', 0.92).split(',')[1]);
  const img = Uint8Array.from(jpeg, (c) => c.charCodeAt(0));
  // single page, sized to the board (PDF user units = 1/72in); the image is embedded as a JPEG
  const pw = Math.round(b.w * 0.75), ph = Math.round(b.h * 0.75);
  const enc = new TextEncoder(); const parts: Uint8Array[] = []; const offsets: number[] = []; let len = 0;
  const push = (d: string | Uint8Array) => { const u = typeof d === 'string' ? enc.encode(d) : d; parts.push(u); len += u.length; };
  const obj = (n: number, body: string | Uint8Array[]) => { offsets[n] = len; push(`${n} 0 obj\n`); typeof body === 'string' ? push(body) : body.forEach(push); push('\nendobj\n'); };
  push('%PDF-1.4\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`);
  obj(4, [enc.encode(`<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.length} >>\nstream\n`), img, enc.encode('\nendstream')]);
  const content = `q ${pw} 0 0 ${ph} 0 0 cm /Im0 Do Q`;
  obj(5, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  const xref = len;
  push(`xref\n0 6\n0000000000 65535 f \n${[1, 2, 3, 4, 5].map((n) => String(offsets[n]).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  download(new Blob(parts as BlobPart[], { type: 'application/pdf' }), `${name}.pdf`);
}

export function exportSVG(e: Engine, name = 'board') {
  const objs = e.all(); if (!objs.length) return toast.error('Nothing to export: the board is empty.');
  const b = bounds(objs); const byId = new Map(objs.map((o) => [o.id, o]));
  const lines = (o: Obj, maxW: number) => e.wrapText(o.text || '', maxW, o.type === 'text' ? 18 : 16);
  const out: string[] = [];
  const textEl = (o: Obj) => {
    if (!o.text) return '';
    const center = o.type === 'rect' || o.type === 'ellipse';
    const ls = lines(o, o.w - 20), lh = 21, total = Math.min(ls.length, Math.max(1, Math.floor((o.h - 12) / lh))) * lh;
    const y0 = center ? o.y + (o.h - total) / 2 : o.y + 10;
    return `<text font-family="system-ui, sans-serif" font-size="${o.type === 'text' ? 18 : 16}" fill="#1f2937" text-anchor="${center ? 'middle' : 'start'}">` +
      ls.slice(0, Math.max(1, Math.floor((o.h - 12) / lh))).map((l, i) => `<tspan x="${center ? o.x + o.w / 2 : o.x + 10}" y="${y0 + i * lh + 16}">${esc(l)}</tspan>`).join('') + '</text>';
  };
  const ordered = [...objs.filter((o) => o.type === 'frame'), ...objs.filter((o) => o.type !== 'frame' && o.type !== 'connector')];
  for (const o of ordered) {
    if (o.type === 'frame') out.push(`<rect x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" fill="#ffffff" fill-opacity=".55" stroke="#8b8fa3" stroke-dasharray="8 6"/><text x="${o.x + 2}" y="${o.y - 8}" font-family="system-ui, sans-serif" font-size="15" font-weight="600" fill="#4b5563">${esc(o.text || 'Frame')}</text>`);
    else if (o.type === 'sticky') out.push(`<rect x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" fill="${o.color || '#fff3a3'}" filter="url(#sh)"/>${textEl(o)}`);
    else if (o.type === 'rect') out.push(`<rect x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" fill="${o.color || '#fff'}" stroke="#4b5563" stroke-width="1.5"/>${textEl(o)}`);
    else if (o.type === 'ellipse') out.push(`<ellipse cx="${o.x + o.w / 2}" cy="${o.y + o.h / 2}" rx="${o.w / 2}" ry="${o.h / 2}" fill="${o.color || '#fff'}" stroke="#4b5563" stroke-width="1.5"/>${textEl(o)}`);
    else out.push(textEl(o));
  }
  for (const o of objs.filter((c) => c.type === 'connector')) {
    const a = byId.get(o.from!), t = byId.get(o.to!); if (!a || !t) continue;
    const p = e.edgeBetween(a, t), ang = Math.atan2(p[3] - p[1], p[2] - p[0]);
    const ah = [[p[2], p[3]], [p[2] - 11 * Math.cos(ang - 0.4), p[3] - 11 * Math.sin(ang - 0.4)], [p[2] - 11 * Math.cos(ang + 0.4), p[3] - 11 * Math.sin(ang + 0.4)]].map((q) => q.join(',')).join(' ');
    out.push(`<line x1="${p[0]}" y1="${p[1]}" x2="${p[2]}" y2="${p[3]}" stroke="#4b5563" stroke-width="2"/><polygon points="${ah}" fill="#4b5563"/>`);
    if (o.text) out.push(`<text x="${(p[0] + p[2]) / 2}" y="${(p[1] + p[3]) / 2 + 4}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="13" fill="#374151" paint-order="stroke" stroke="#fff" stroke-width="4">${esc(o.text)}</text>`);
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${b.x1} ${b.y1} ${b.w} ${b.h}" width="${b.w}" height="${b.h}"><defs><filter id="sh" x="-10%" y="-10%" width="130%" height="130%"><feDropShadow dx="0" dy="3" stdDeviation="4" flood-opacity=".18"/></filter></defs><rect x="${b.x1}" y="${b.y1}" width="${b.w}" height="${b.h}" fill="#f7f7fa"/>${out.join('')}</svg>`;
  download(new Blob([svg], { type: 'image/svg+xml' }), `${name}.svg`);
}
