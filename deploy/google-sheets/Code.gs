// One private API executable per spreadsheet. Only this entry point is public.
function leaflogue(request) {
  const id = PropertiesService.getScriptProperties().getProperty("SPREADSHEET_ID");
  if (!id || id !== request.spreadsheetId) return { error: "library" };
  if (request.version !== 1) return { error: "version" };
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return { error: "busy" };
  try {
    return exchange_(id, request);
  } catch (error) {
    if (error instanceof SyntaxError || error.message === "damaged") return { error: "damaged" };
    throw error;
  } finally {
    lock.releaseLock();
  }
}

const tabs_ = ["_Leaflogue", "Books", "Quotes", "Reflections", "Threads"];
const types_ = ["book", "highlight", "note", "thread", "tag", "collection", "setting", "work-link", "daily-selection"];
const uuid_ = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const headings_ = ["ID", "Book ID", "Preview", "Revision"];
function digest_(text) {
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8));
}
function read_(id, range) {
  return Sheets.Spreadsheets.Values.get(id, range, { valueRenderOption: "FORMULA" }).values || [];
}
function write_(sheet, offset, cells) {
  const rows = cells.map(values => ({ values: values.map(stringValue => ({ userEnteredValue: { stringValue } })) }));
  return { updateCells: { start: { sheetId: sheet.sheetId, rowIndex: offset, columnIndex: 0 }, rows, fields: "userEnteredValue" } };
}
function grow_(requests, sheet, rows, columns) {
  for (const [dimension, length] of [["ROWS", rows - sheet.gridProperties.rowCount], ["COLUMNS", columns - sheet.gridProperties.columnCount]]) {
    if (length > 0) requests.push({ appendDimension: { sheetId: sheet.sheetId, dimension, length } });
  }
}
function chunks_(parts) {
  if (!parts.length || parts.some(p => typeof p !== "string" || !p.startsWith(":"))) throw new Error("damaged");
  return parts.map(p => p.slice(1)).join("");
}

// One immutable row per sequence. Column A is the compact writer/receipt
// index. B onward contains the original record, split at Unicode boundaries.
function indexCell_(record, text) {
  const c = record.change;
  return JSON.stringify([c.entityType, record.entityId, c.deviceId, c.deviceRevision, c.operation,
    record.checkpoint, record.ids, digest_(text)]);
}
function header_(root, owner, index) {
  return ["Leaflogue/2", root, index.length + ":" + digest_(root + JSON.stringify(index)), owner];
}
function append_(requests, sheet, root, owner, index, records) {
  const start = index.length + 1;
  const rows = records.map(record => {
    const text = JSON.stringify(record);
    const cell = indexCell_(record, text);
    index.push(cell);
    return [cell, ...text.match(/.{1,20000}/gsu).map(chunk => ":" + chunk)];
  });
  grow_(requests, sheet, index.length + 1, rows.reduce((max, row) => Math.max(max, row.length), 4));
  requests.push(write_(sheet, 0, [header_(root, owner, index)]));
  if (rows.length) requests.push(write_(sheet, start, rows));
}
function migrate_(id, sheet, root, checksum, owner) {
  const old = read_(id, "'_Leaflogue'!A2:A");
  const text = old.length ? chunks_(old.map(row => row[0])) : "";
  if (digest_(root + text) !== checksum) throw new Error("damaged");
  const records = text ? JSON.parse(text) : [];
  const requests = [{ updateCells: { range: { sheetId: sheet.sheetId, startRowIndex: 1 }, fields: "userEnteredValue" } }];
  const index = [];
  append_(requests, sheet, root, owner, index, records);
  // Changing the header, clearing old chunks and writing the same records
  // (including receipts and checkpoints) succeeds or fails as one transaction.
  Sheets.Spreadsheets.batchUpdate({ requests }, id);
  return index;
}
function exchange_(id, req) {
  const api = Sheets.Spreadsheets;
  const owner = digest_(ScriptApp.getScriptId() + ":" + id);
  const sheets = api.get(id, { fields: "sheets(properties)" }).sheets.map(s => s.properties);
  const byName = tabs_.map(title => sheets.find(s => s.title === title));
  const log = byName[0];
  if (!log && sheets.length === 1 && !byName.some(Boolean)) {
    if (read_(id, "'" + sheets[0].title.replace(/'/g, "''") + "'").length) return { error: "damaged" };
    if (req.action === "check") return { initialized: false };
    if (req.action !== "initialize") return { error: "empty" };
    const root = Utilities.getUuid();
    const created = tabs_.map((title, i) => ({
      title, sheetId: (sheets[0].sheetId + i + 1) % 2147483647, hidden: i === 0,
      gridProperties: { rowCount: 100, columnCount: 4, frozenRowCount: 1 }
    }));
    const requests = created.map(properties => ({ addSheet: { properties } }));
    requests.push({ deleteSheet: { sheetId: sheets[0].sheetId } });
    created.forEach((sheet, i) => requests.push(write_(sheet, 0, [i ? headings_ : header_(root, owner, [])])));
    api.batchUpdate({ requests }, id);
    return { initialized: true, root, schemaVersion: 2 };
  }
  if (byName.some(s => !s)) return { error: "damaged" };
  const [version, root, checksum, binding] = read_(id, "'_Leaflogue'!A1:D1")[0] || [];
  if (binding !== owner) return { error: "library" };
  if (!uuid_.test(root)) return { error: "damaged" };
  let index;
  if (version === "Leaflogue/1") {
    if (req.action === "check") return { initialized: true, root, schemaVersion: 1 };
    if (req.action !== "initialize" && req.root !== root) return { error: "library" };
    index = migrate_(id, log, root, checksum, owner);
  } else if (version !== "Leaflogue/2") return { error: "version" };
  if (req.action !== "check" && req.action !== "initialize" && req.root !== root) return { error: "library" };
  if (req.action === "pull" && !index) return pull_(id, req, root, Number(checksum.split(":")[0]));
  if (!index) {
    index = read_(id, "'_Leaflogue'!A2:A").map(row => row[0]);
    if (header_(root, owner, index)[2] !== checksum) return { error: "damaged" };
  }
  if (req.action === "check" || req.action === "initialize") return { initialized: true, root, schemaVersion: 2 };
  if (req.action === "pull") return pull_(id, req, root, index.length);
  if (req.action === "validate") {
    const n = req.cursor.afterSequence;
    return { valid: Number.isSafeInteger(n) && n >= 0 && n <= index.length && req.cursor.generation === 1 &&
      req.cursor.checkpoint === (n ? JSON.parse(index[n - 1])[5] : root) };
  }
  if (req.action !== "submit" || !uuid_.test(req.deviceId) || !Array.isArray(req.batch)) return { error: "input" };
  return submit_(id, byName, root, owner, index, req);
}
function pull_(id, req, root, count) {
  const n = req.cursor.afterSequence;
  if (!Number.isSafeInteger(count) || !Number.isSafeInteger(n) || n < 0 || n > count ||
      req.cursor.generation !== 1 || !Number.isSafeInteger(req.limit) || req.limit < 1) return { error: "cursor" };
  const end = Math.min(count, n + Math.min(100, req.limit));
  // Include the preceding record to verify the resume checkpoint.
  const rows = end ? read_(id, "'_Leaflogue'!" + Math.max(2, n + 1) + ":" + (end + 1)) : [];
  if (rows.length !== end - n + (n ? 1 : 0)) return { error: "damaged" };
  const records = [];
  let size = 0;
  if (!n && req.cursor.checkpoint !== root) return { error: "cursor" };
  for (let i = 0; i < rows.length; i++) {
    const text = chunks_(rows[i].slice(1));
    const r = JSON.parse(text);
    if (indexCell_(r, text) !== rows[i][0]) return { error: "damaged" };
    if (i === 0 && n) {
      if (req.cursor.checkpoint !== r.checkpoint) return { error: "cursor" };
      continue;
    }
    size += text.length;
    if (records.length && size > 350000) break;
    records.push(r);
  }
  return { records, done: n + records.length === count };
}
function submit_(id, sheets, root, owner, index, req) {
  const receipts = new Map(), winners = new Map(), claims = new Set(), changed = new Map();
  function remember([type, entityId, device, revision, operation, , ids], change) {
    const key = type + ":" + entityId;
    const prior = winners.get(key);
    if (!prior || (operation !== prior.operation ? operation === "tombstone" :
        revision > prior.revision || (revision === prior.revision && device > prior.device))) {
      winners.set(key, { operation, revision, device });
      if (change) changed.set(key, change);
    }
    for (const op of ids) receipts.set(op, key);
    claims.add([key, device, revision, operation].join(":"));
  }
  index.forEach(cell => remember(JSON.parse(cell)));
  const records = [], accepted = [];
  for (const { change: c, entityId, ids } of req.batch) {
    const key = c.entityType + ":" + entityId;
    const field = c.entityType === "daily-selection" ? "dailySelection" : c.entityType === "work-link" ? "link" : c.entityType;
    if (!types_.includes(c.entityType) || !uuid_.test(entityId) || c.deviceId !== req.deviceId ||
        !Number.isSafeInteger(c.deviceRevision) || c.deviceRevision < 1 ||
        !(c.operation === "tombstone" ? c.entityId === entityId : c.operation === "upsert" && c[field] && c[field].id === entityId) ||
        !Array.isArray(ids) || ids.some(op => !op.startsWith(req.deviceId + ":") || !/^[1-9][0-9]*$/.test(op.slice(37)) ||
          (receipts.has(op) && receipts.get(op) !== key))) return { error: "input" };
    accepted.push(...ids);
    const fresh = ids.filter(op => !receipts.has(op));
    if (ids.length ? !fresh.length : claims.has([key, c.deviceId, c.deviceRevision, c.operation].join(":"))) continue;
    const record = { change: c, entityId, ids: fresh, checkpoint: Utilities.getUuid(), changedAt: Date.now() };
    records.push(record);
    remember([c.entityType, entityId, c.deviceId, c.deviceRevision, c.operation, record.checkpoint, fresh], c);
  }
  if (records.length) {
    const requests = [];
    append_(requests, sheets[0], root, owner, index, records);
    updateViews_(id, requests, sheets, winners, changed);
    Sheets.Spreadsheets.batchUpdate({ requests }, id);
  }
  return { accepted };
}
function updateViews_(id, requests, sheets, winners, changed) {
  const removed = new Set();
  for (const [key, c] of changed) if (c.entityType === "book" && c.operation === "tombstone") removed.add(c.entityId);
  for (let i = 1; i < tabs_.length; i++) {
    const type = types_[i - 1];
    const children = removed.size && (type === "highlight" || type === "note");
    const updates = new Map();
    for (const [key, c] of changed) {
      if (c.entityType !== type) continue;
      const entity = c[type];
      if (c.operation === "tombstone" || winners.get("book:" + entity.bookId)?.operation === "tombstone") {
        updates.set(key.slice(type.length + 1), null);
      } else {
        const preview = entity.title || entity.text || entity.markdown || entity.name || "";
        updates.set(entity.id, [entity.id, entity.bookId || "", Array.from(preview).slice(0, 500).join(""), String(c.deviceRevision)]);
      }
    }
    if (!updates.size && !children) continue;
    // Locate by ID each time so sorting a view never redirects a write.
    const sheet = sheets[i];
    const rows = read_(id, "'" + tabs_[i] + "'!A:B");
    if (!rows.length) rows.push(headings_);
    const added = [];
    if (rows[0][0] !== "ID") throw new Error("damaged");
    if (rows[0] === headings_) requests.push(write_(sheet, 0, [headings_]));
    rows.forEach(([key, parent], position) => {
      if (!position || (!updates.has(key) && !removed.has(parent))) return;
      const value = removed.has(parent) ? null : updates.get(key);
      requests.push(write_(sheet, position, [value || ["", "", "", ""]]));
      updates.delete(key);
    });
    for (const row of updates.values()) if (row) added.push(row);
    if (added.length) {
      grow_(requests, sheet, rows.length + added.length, 4);
      requests.push(write_(sheet, rows.length, added));
    }
  }
}
