// One private API executable per spreadsheet. Only this entry point is public.
function leaflogue(request) {
  const id = PropertiesService.getScriptProperties().getProperty("SPREADSHEET_ID");
  if (!id || id !== request.spreadsheetId) return { error: "library" };
  if (request.version !== 1) return { error: "version" };
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return { error: "busy" };
  try {
    return exchange_(id, request);
  } finally {
    lock.releaseLock();
  }
}

const tabs_ = ["_Leaflogue", "Books", "Quotes", "Reflections", "Threads"];
const types_ = ["book", "highlight", "note", "thread", "tag", "collection", "setting", "work-link", "daily-selection"];
const uuid_ = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
function digest_(text) {
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8));
}
function row_(cells) {
  return { values: cells.map(stringValue => ({ userEnteredValue: { stringValue } })) };
}
function write_(sheetId, rows, columns) {
  // A bounded range clears obsolete view rows. Never parse user text as formulas.
  return { updateCells: { range: { sheetId, endColumnIndex: columns }, rows, fields: "userEnteredValue" } };
}
function cursor_(root, records, n) {
  return { generation: 1, afterSequence: n, checkpoint: n ? records[n - 1].checkpoint : root };
}
function exchange_(id, req) {
  const api = Sheets.Spreadsheets;
  // A second script project would use a different lock. Refuse even if
  // its owner has access to the same spreadsheet.
  const owner = digest_(ScriptApp.getScriptId() + ":" + id);
  const sheets = api.get(id, { fields: "sheets(properties)" }).sheets.map(s => s.properties);
  const byName = tabs_.map(title => sheets.find(s => s.title === title));
  if (!byName[0] && sheets.length === 1 && !byName.some(Boolean)) {
    const range = "'" + sheets[0].title.replace(/'/g, "''") + "'";
    if (api.Values.get(id, range, { valueRenderOption: "FORMULA" }).values) return { error: "damaged" };
    if (req.action === "check") return { initialized: false };
    if (req.action !== "initialize") return { error: "empty" };
    const root = Utilities.getUuid();
    const requests = tabs_.map((title, i) => ({ addSheet: { properties: {
      title, sheetId: sheets[0].sheetId + i + 1, hidden: i === 0,
      gridProperties: { rowCount: 100, columnCount: 4, frozenRowCount: 1 }
    } } }));
    requests.push({ deleteSheet: { sheetId: sheets[0].sheetId } });
    requests.push(write_(requests[0].addSheet.properties.sheetId, [row_(["Leaflogue/1", root, digest_(root), owner])], 4));
    api.batchUpdate({ requests }, id);
    return { initialized: true, root };
  }
  if (byName.some(s => !s)) return { error: "damaged" };
  const rows = api.Values.get(id, "'_Leaflogue'", { valueRenderOption: "FORMULA" }).values || [];
  const [version, root, checksum, binding] = rows[0] || [];
  if (binding !== owner) return { error: "library" };
  if (version !== "Leaflogue/1") return { error: "version" };
  if (!uuid_.test(root)) return { error: "damaged" };
  // Chunk JSON by Unicode code point. Prefix every chunk to preserve literal
  // strings even if a chunk starts with '=' or looks like a number.
  const parts = rows.slice(1).map(r => r[0]);
  const text = parts.map(p => String(p).slice(1)).join("");
  if (parts.some(p => typeof p !== "string" || !p.startsWith(":")) || digest_(root + text) !== checksum) return { error: "damaged" };
  const records = text ? JSON.parse(text) : [];
  if (req.action === "check" || req.action === "initialize") return { initialized: true, root };
  if (req.root !== root) return { error: "library" };
  if (req.action === "pull" || req.action === "validate") {
    const n = req.cursor.afterSequence;
    const valid = Number.isSafeInteger(n) && n >= 0 && n <= records.length && req.cursor.generation === 1 &&
      req.cursor.checkpoint === cursor_(root, records, n).checkpoint;
    if (req.action === "validate") return { valid };
    if (!valid) return { error: "cursor" };
    const result = [];
    let size = 0;
    for (const r of records.slice(n, n + Math.min(64, req.limit))) {
      size += JSON.stringify(r).length;
      if (result.length && size > 350000) break;
      result.push(r);
    }
    return { records: result, done: n + result.length === records.length };
  }
  if (req.action !== "submit" || !uuid_.test(req.deviceId) || !Array.isArray(req.batch)) return { error: "input" };
  const receipts = new Map();
  const winners = new Map();
  function index(record) {
    const c = record.change;
    const key = c.entityType + ":" + record.entityId;
    const prior = winners.get(key);
    // Mirror incomingWriterWins for display only. All claims, including losing
    // bodies and status events, go through the desktop conflict resolver.
    if (!prior || (c.operation !== prior.operation ? c.operation === "tombstone" :
        c.deviceRevision > prior.deviceRevision || (c.deviceRevision === prior.deviceRevision && c.deviceId > prior.deviceId))) {
      winners.set(key, c);
    }
    for (const op of record.ids) receipts.set(op, key);
  }
  records.forEach(index);
  const before = records.length;
  const accepted = [];
  for (const item of req.batch) {
    const { change: c, entityId, ids } = item;
    const key = c.entityType + ":" + entityId;
    const field = c.entityType === "daily-selection" ? "dailySelection" : c.entityType === "work-link" ? "link" : c.entityType;
    if (!types_.includes(c.entityType) || !uuid_.test(entityId) || c.deviceId !== req.deviceId ||
        !Number.isSafeInteger(c.deviceRevision) || c.deviceRevision < 1 ||
        !(c.operation === "tombstone" ? c.entityId === entityId : c.operation === "upsert" && c[field] && c[field].id === entityId) ||
        !Array.isArray(ids) || ids.some(op => !op.startsWith(req.deviceId + ":") || !/^[1-9][0-9]*$/.test(op.split(":").slice(1).join(":")) ||
          (receipts.has(op) && receipts.get(op) !== key))) return { error: "input" };
    accepted.push(...ids);
    const fresh = ids.filter(op => !receipts.has(op));
    if (ids.length && !fresh.length) continue;
    if (!ids.length && records.some(r => r.entityId === entityId && r.change.entityType === c.entityType &&
        r.change.deviceId === c.deviceId && r.change.deviceRevision === c.deviceRevision && r.change.operation === c.operation)) continue;
    const record = { change: c, entityId, ids: fresh, checkpoint: Utilities.getUuid(), changedAt: Date.now() };
    records.push(record);
    index(record);
  }
  if (records.length !== before) {
    const data = JSON.stringify(records);
    if (data.length > 1000000) return { error: "full" };
    const log = [row_([version, root, digest_(root + data), owner])];
    for (const chunk of data.match(/.{1,20000}/gsu)) log.push(row_([":" + chunk]));
    const requests = [write_(byName[0].sheetId, log, 4)];
    for (let i = 1; i < tabs_.length; i++) {
      const type = types_[i - 1];
      const view = [row_(["ID", "Book ID", "Preview", "Revision"])];
      for (const c of winners.values()) {
        if (c.entityType !== type || c.operation === "tombstone") continue;
        const entity = c[type];
        const parent = winners.get("book:" + entity.bookId);
        if (parent && parent.operation === "tombstone") continue;
        const preview = entity.title || entity.text || entity.markdown || entity.name || "";
        view.push(row_([entity.id, entity.bookId || "", Array.from(preview).slice(0, 500).join(""), String(c.deviceRevision)]));
      }
      const sheet = byName[i];
      if (view.length > sheet.gridProperties.rowCount) requests.push({ appendDimension: {
        sheetId: sheet.sheetId, dimension: "ROWS", length: view.length - sheet.gridProperties.rowCount
      } });
      requests.push(write_(sheet.sheetId, view, 4));
    }
    api.batchUpdate({ requests }, id);
  }
  return { accepted };
}
