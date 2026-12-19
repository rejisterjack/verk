/**
 * A small ZIP writer, for exports. Entries are stored, not compressed: CSV and Markdown hardly
 * shrink, and every reader opens stored entries. Names are UTF-8. Checked limits: 65,535 entries,
 * 4 GB for the whole archive, unique names, and no path in a name.
 */

export class ZipError extends Error {}

export type ZipEntry = {
  /** Forward slashes, no leading slash, no `..`: `issues.csv`, `attachments/ENG-1/spec.png`. */
  name: string;
  data: Uint8Array | string;
};

const MAX_ENTRIES = 0xffff;
const MAX_BYTES = 0xffffffff;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);

  for (let n = 0; n < 256; n++) {
    let value = n;

    for (let bit = 0; bit < 8; bit++) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[n] = value >>> 0;
  }

  return table;
})();

/** The CRC-32 of a buffer, as the ZIP format defines it. */
export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;

  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  }

  return (crc ^ 0xffffffff) >>> 0;
}

function encodeName(name: string): Uint8Array {
  const clean = name.replace(/\\/g, "/");

  if (
    !clean ||
    clean.startsWith("/") ||
    clean.split("/").some((part) => !part || part === "..")
  ) {
    throw new ZipError(`"${name}" is not a usable entry name`);
  }
  const bytes = new TextEncoder().encode(clean);

  if (bytes.byteLength > MAX_ENTRIES) {
    throw new ZipError(`"${name}" is too long for a ZIP entry`);
  }

  return bytes;
}

/** DOS time has no zone and starts in 1980; an earlier date is clamped. */
function dosDateTime(date: Date): { time: number; date: number } {
  const year = Math.max(1980, date.getUTCFullYear());

  return {
    time:
      (date.getUTCHours() << 11) |
      (date.getUTCMinutes() << 5) |
      (date.getUTCSeconds() >> 1),
    date:
      ((year - 1980) << 9) |
      ((date.getUTCMonth() + 1) << 5) |
      date.getUTCDate(),
  };
}

/**
 * One archive from the entries, in the order given, with every entry's time set to `modified`.
 * The bytes own their buffer, which is what lets a `Response` body take them as they are.
 */
export function zipStore(
  entries: ZipEntry[],
  modified: Date = new Date(),
): Uint8Array<ArrayBuffer> {
  if (entries.length > MAX_ENTRIES) {
    throw new ZipError(`an archive holds at most ${MAX_ENTRIES} entries`);
  }
  const encoder = new TextEncoder();
  const packed = entries.map((entry) => {
    const name = encodeName(entry.name);
    const data =
      typeof entry.data === "string" ? encoder.encode(entry.data) : entry.data;

    return { name, data, crc: crc32(data) };
  });
  const seen = new Set<string>();

  for (const entry of packed) {
    const name = new TextDecoder().decode(entry.name);

    if (seen.has(name)) throw new ZipError(`"${name}" appears twice`);
    seen.add(name);
  }
  const localBytes = packed.reduce(
    (sum, entry) => sum + 30 + entry.name.byteLength + entry.data.byteLength,
    0,
  );
  const centralBytes = packed.reduce(
    (sum, entry) => sum + 46 + entry.name.byteLength,
    0,
  );
  const total = localBytes + centralBytes + 22;

  if (total > MAX_BYTES) throw new ZipError("the archive would be over 4 GB");

  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  const { time, date } = dosDateTime(modified);
  const central: {
    name: Uint8Array;
    crc: number;
    size: number;
    offset: number;
  }[] = [];
  let offset = 0;

  for (const entry of packed) {
    view.setUint32(offset, 0x04034b50, true);
    view.setUint16(offset + 4, 20, true);
    view.setUint16(offset + 6, 0x0800, true);
    view.setUint16(offset + 8, 0, true);
    view.setUint16(offset + 10, time, true);
    view.setUint16(offset + 12, date, true);
    view.setUint32(offset + 14, entry.crc, true);
    view.setUint32(offset + 18, entry.data.byteLength, true);
    view.setUint32(offset + 22, entry.data.byteLength, true);
    view.setUint16(offset + 26, entry.name.byteLength, true);
    view.setUint16(offset + 28, 0, true);
    out.set(entry.name, offset + 30);
    out.set(entry.data, offset + 30 + entry.name.byteLength);
    central.push({
      name: entry.name,
      crc: entry.crc,
      size: entry.data.byteLength,
      offset,
    });
    offset += 30 + entry.name.byteLength + entry.data.byteLength;
  }

  const centralStart = offset;

  for (const entry of central) {
    view.setUint32(offset, 0x02014b50, true);
    view.setUint16(offset + 4, 20, true);
    view.setUint16(offset + 6, 20, true);
    view.setUint16(offset + 8, 0x0800, true);
    view.setUint16(offset + 10, 0, true);
    view.setUint16(offset + 12, time, true);
    view.setUint16(offset + 14, date, true);
    view.setUint32(offset + 16, entry.crc, true);
    view.setUint32(offset + 20, entry.size, true);
    view.setUint32(offset + 24, entry.size, true);
    view.setUint16(offset + 28, entry.name.byteLength, true);
    view.setUint16(offset + 30, 0, true);
    view.setUint16(offset + 32, 0, true);
    view.setUint16(offset + 34, 0, true);
    view.setUint16(offset + 36, 0, true);
    view.setUint32(offset + 38, 0, true);
    view.setUint32(offset + 42, entry.offset, true);
    out.set(entry.name, offset + 46);
    offset += 46 + entry.name.byteLength;
  }

  view.setUint32(offset, 0x06054b50, true);
  view.setUint16(offset + 4, 0, true);
  view.setUint16(offset + 6, 0, true);
  view.setUint16(offset + 8, central.length, true);
  view.setUint16(offset + 10, central.length, true);
  view.setUint32(offset + 12, offset - centralStart, true);
  view.setUint32(offset + 16, centralStart, true);
  view.setUint16(offset + 20, 0, true);

  return out;
}
