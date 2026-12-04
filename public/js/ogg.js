// WhatsApp voice notes must be OGG with Opus sound. Chrome, Android and Safari record Opus inside WebM,
// so the same sound packets are re-packed into OGG here (nothing is re-encoded).

const MASTERS = new Set([0x1a45dfa3 /* header: skipped below */, 0x18538067, 0x1f43b675, 0x1654ae6b, 0xae, 0xa0]);
function vint(b, i, keepMarker) {
  const first = b[i];
  let len = 1;
  while (len <= 8 && !(first & (0x80 >> (len - 1)))) len++;
  if (len > 8 || i + len > b.length) return null;
  let v = keepMarker ? first : first & (0xff >> len), allOnes = (first & (0xff >> len)) === (0xff >> len);
  for (let k = 1; k < len; k++) { v = v * 256 + b[i + k]; if (b[i + k] !== 0xff) allOnes = false; }
  return { v, len, unknown: !keepMarker && allOnes };
}

/** Opus header and sound packets of a WebM recording. */
export function readWebm(b) {
  let i = 0, head = null;
  const packets = [];
  while (i < b.length) {
    const id = vint(b, i, true); if (!id) break;
    const size = vint(b, i + id.len); if (!size) break;
    const start = i + id.len + size.len;
    if (id.v !== 0x1a45dfa3 && MASTERS.has(id.v)) { i = start; continue; } // look inside (the browser leaves some sizes open)
    if (size.unknown) break;
    const end = Math.min(b.length, start + size.v);
    if (id.v === 0x63a2) head = b.subarray(start, end);
    if (id.v === 0xa3 || id.v === 0xa1) {
      const track = vint(b, start);
      const flags = b[start + track.len + 2];
      if (flags & 0x06) throw new Error('Unsupported recording layout');
      packets.push(b.subarray(start + track.len + 3, end));
    }
    i = end;
  }
  if (!head || String.fromCharCode(...head.subarray(0, 8)) !== 'OpusHead' || !packets.length) throw new Error('The recording has no sound');
  return { head, packets };
}

// length of one Opus packet in 48 kHz samples, from its first byte(s)
function samples(p) {
  const config = p[0] >> 3, code = p[0] & 3;
  const one = config < 12 ? [480, 960, 1920, 2880][config % 4] : config < 16 ? [480, 960][config % 2] : [120, 240, 480, 960][config % 4];
  return one * (code === 0 ? 1 : code === 3 ? p[1] & 0x3f : 2);
}

const CRC = Array.from({ length: 256 }, (_, n) => { let r = n << 24; for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1; return r >>> 0; });
function page(serial, seq, type, granule, packets) {
  const lacing = [];
  for (const p of packets) { for (let n = p.length; n >= 255; n -= 255) lacing.push(255); lacing.push(p.length % 255); }
  const out = new Uint8Array(27 + lacing.length + packets.reduce((s, p) => s + p.length, 0)), v = new DataView(out.buffer);
  out.set([0x4f, 0x67, 0x67, 0x53, 0, type]);
  v.setUint32(6, granule % 2 ** 32, true); v.setUint32(10, Math.floor(granule / 2 ** 32), true);
  v.setUint32(14, serial, true); v.setUint32(18, seq, true);
  out[26] = lacing.length; out.set(lacing, 27);
  let at = 27 + lacing.length;
  for (const p of packets) { out.set(p, at); at += p.length; }
  let crc = 0;
  for (const x of out) crc = ((crc << 8) ^ CRC[((crc >>> 24) ^ x) & 0xff]) >>> 0;
  v.setUint32(22, crc, true);
  return out;
}

export function webmToOgg(bytes) {
  const { head, packets } = readWebm(bytes);
  const serial = 0x43584f58, vendor = new TextEncoder().encode('CodeofX');
  const tags = new Uint8Array(8 + 4 + vendor.length + 4);
  tags.set(new TextEncoder().encode('OpusTags')); new DataView(tags.buffer).setUint32(8, vendor.length, true); tags.set(vendor, 12);
  const pages = [page(serial, 0, 2, 0, [head]), page(serial, 1, 0, 0, [tags])];
  let batch = [], segs = 0, granule = 0;
  const flush = (last) => { if (batch.length) pages.push(page(serial, pages.length, last ? 4 : 0, granule, batch)); batch = []; segs = 0; };
  packets.forEach((p, n) => {
    const need = Math.floor(p.length / 255) + 1;
    if (segs + need > 255 || batch.length >= 50) flush(false);
    batch.push(p); segs += need; granule += samples(p);
    if (n === packets.length - 1) flush(true);
  });
  const out = new Uint8Array(pages.reduce((s, p) => s + p.length, 0));
  let at = 0; for (const p of pages) { out.set(p, at); at += p.length; }
  return out;
}
