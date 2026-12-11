/* Nodus for Zotero — local Reading API. Lets AI agents and scripts outside Zotero
 * read and change the reading queue (the library's general queue or a collection's)
 * through Zotero's own local HTTP server, without MCP.
 *
 *   http://127.0.0.1:23119/nodus/reading/help   plain-text guide, no token needed
 *
 * Every other route needs the token shown in Settings → Local API, sent as
 * "Authorization: Bearer <token>" (or "X-Nodus-Token: <token>"). Zotero's server
 * already refuses requests that come from web pages and any Host other than
 * localhost, so the token guards against other programs on the computer.
 * Changes go through the Reading Manager, so "Undo reading change" undoes them too.
 */
import { STATUSES, itemKey, collectionQueue, moveInQueue } from "./reading-state.sys.mjs";

export const API_PATH = "/nodus/reading";
export const API_ROUTES = ["", "/help", "/queue", "/collections", "/search", "/status", "/undo"];
const MAX_ITEMS = 500;
const ITEM_KEY = /^[A-Z0-9]{8}$/;

export class ApiError extends Error {
  constructor(status, code, message) { super(message || code); this.status = status; this.code = code; }
}

// A fresh 32-byte token, hex. Web Crypto where the scope has it; otherwise the
// platform's generator; checked, because a scope can lack one or return nothing.
const hexOf = (bytes) => Array.from(bytes || [], (b) => (b & 255).toString(16).padStart(2, "0")).join("");
export function newToken(crypto = globalThis.crypto) {
  const sources = [
    () => crypto.getRandomValues(new Uint8Array(32)),
    () => Cc["@mozilla.org/security/random-generator;1"].getService(Ci.nsIRandomGenerator).generateRandomBytes(32),
    // UUIDs v4 come from the secure generator: two give 244 random bits.
    () => [Services.uuid.generateUUID(), Services.uuid.generateUUID()].map(String).join("").replace(/[^0-9a-f]/gi, "").toLowerCase(),
  ];
  for (const source of sources) {
    let token = "";
    try { const value = source(); token = typeof value === "string" ? value : hexOf(value); } catch (e) {}
    if (/^[0-9a-f]{64}$/.test(token)) return token;
  }
  throw new Error("No secure random source for the Reading API token");
}

// Compares in constant time, so the answer's timing says nothing about the token.
export function sameToken(given, expected) {
  const a = String(given || ""), b = String(expected || "");
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function requestToken(headers) {
  const h = headers || {};
  const auth = String(h.authorization || "");
  const bearer = /^Bearer\s+(\S+)\s*$/i.exec(auth);
  return bearer ? bearer[1] : String(h["x-nodus-token"] || "").trim();
}

export function helpText(base) {
  return `Nodus for Zotero — Reading API
Base URL: ${base}
Auth: every route except /help needs the header "Authorization: Bearer <token>".
      The token is in Zotero → Nodus → Settings → Local API.
Bodies are JSON ("Content-Type: application/json"); answers are JSON.

Queues. Each library has a general queue, and each collection has its own.
  Pick one with "collection" (its key, or its exact name) — leave it out for the
  general queue. "library" is a libraryID (default: My Library), see GET ${API_PATH}.
Items. Refer to an item by its Zotero key ("ABCD1234"), "libraryID:KEY" or its
  numeric id. An attachment stands for its parent item.

GET  ${API_PATH}                      libraries and the API version
GET  ${API_PATH}/collections[?library=1]   collections with their key, path and queue length
GET  ${API_PATH}/search?q=words[&library=1][&collection=…][&limit=25]
                                     find items by title, creator or year
GET  ${API_PATH}/queue[?collection=…][&library=1]   the queue in order
POST ${API_PATH}/queue   {"collection"?, "library"?, "action", …}
       "add"     items:[…], position?: 1-based place (default: the end)
       "remove"  items:[…]
       "move"    items:[…], position: 1-based place, or "start" / "end"
       "set"     items:[…]  the queue becomes exactly this list, in this order
       "clear"
       expected?: the "expected" list from your last GET of the queue; if the
                  queue changed meanwhile, nothing happens: 409 "queue_changed".
POST ${API_PATH}/status  {"items":[…], "status"?, "progress"?}
       status: ${STATUSES.join(" | ")}; progress: 0–100
POST ${API_PATH}/undo    undo the latest reading change (yours or the user's)

Example:
  curl -s -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \\
    -d '{"action":"add","items":["ABCD1234"],"position":1}' ${base}/queue
`;
}

// Zotero, the Reading Manager and the token come in from outside, so tests can
// stand in for them.
export function createReadingApi({ Zotero, manager, getToken, version = "" }) {
  const libraries = () => {
    let all = [];
    try { all = Zotero.Libraries.getAll(); } catch (e) {}
    return all.filter((lib) => lib && (lib.libraryType === "user" || lib.libraryType === "group"))
      .map((lib) => ({ libraryID: lib.libraryID, name: lib.name, type: lib.libraryType, editable: lib.editable !== false }));
  };

  function libraryOf(raw) {
    if (raw == null || raw === "") return Zotero.Libraries.userLibraryID;
    const id = Number(raw);
    if (!Number.isInteger(id) || !libraries().some((lib) => lib.libraryID === id)) throw new ApiError(404, "library_not_found", "No library " + raw + ".");
    return id;
  }

  function collectionPath(col) {
    const names = [col.name];
    let parent = col.parentKey ? Zotero.Collections.getByLibraryAndKey(col.libraryID, col.parentKey) : null;
    for (let depth = 0; parent && depth < 50; depth++) {
      names.unshift(parent.name);
      parent = parent.parentKey ? Zotero.Collections.getByLibraryAndKey(parent.libraryID, parent.parentKey) : null;
    }
    return names.join(" / ");
  }

  function allCollections(libraryID) {
    return (Zotero.Collections.getByLibrary(libraryID, true) || []).filter((col) => col && !col.deleted);
  }

  // By key first, then by exact name or path (case and accents as written).
  function collectionOf(raw, libraryID) {
    const ref = String(raw).trim();
    if (ITEM_KEY.test(ref)) {
      const col = Zotero.Collections.getByLibraryAndKey(libraryID, ref);
      if (col && !col.deleted) return col;
    }
    const wanted = ref.toLowerCase();
    const all = allCollections(libraryID);
    let found = all.filter((col) => col.name.toLowerCase() === wanted);
    if (!found.length) found = all.filter((col) => collectionPath(col).toLowerCase() === wanted);
    if (found.length === 1) return found[0];
    if (found.length > 1) throw new ApiError(409, "collection_ambiguous", "Several collections are called \"" + ref + "\"; use its key: " + found.map((col) => col.key + " (" + collectionPath(col) + ")").join(", "));
    throw new ApiError(404, "collection_not_found", "No collection \"" + ref + "\" in library " + libraryID + ".");
  }

  function scopeOf(source) {
    const get = (k) => (source && typeof source.get === "function" ? source.get(k) : source && source[k]);
    const libraryID = libraryOf(get("library"));
    const raw = get("collection");
    if (raw == null || raw === "") return { ...manager.globalScope(libraryID), type: "library" };
    const col = collectionOf(raw, libraryID);
    return { id: collectionQueue(col), libraryID, collection: col, name: col.name, type: "collection" };
  }

  function itemOf(raw, libraryID) {
    let item = null;
    if (raw && typeof raw === "object") {
      if (raw.key) return itemOf((raw.libraryID != null ? raw.libraryID + ":" : "") + raw.key, libraryID);
      if (raw.id != null || raw.itemID != null) return itemOf(raw.id ?? raw.itemID, libraryID);
    }
    const ref = String(raw == null ? "" : raw).trim();
    const pair = /^(\d+):([A-Z0-9]{8})$/.exec(ref);
    if (pair) item = Zotero.Items.getByLibraryAndKey(Number(pair[1]), pair[2]);
    else if (ITEM_KEY.test(ref)) item = Zotero.Items.getByLibraryAndKey(libraryID, ref);
    else if (/^\d+$/.test(ref)) item = Zotero.Items.get(Number(ref));
    const top = item ? manager.reference(item, true) : null;
    if (!top) throw new ApiError(404, "item_not_found", "No regular item \"" + ref + "\" in library " + libraryID + ".");
    return top;
  }

  function itemsOf(list, scope) {
    if (!Array.isArray(list) || !list.length) throw new ApiError(400, "items_required", "\"items\" must be a non-empty list.");
    if (list.length > MAX_ITEMS) throw new ApiError(400, "too_many_items", "At most " + MAX_ITEMS + " items per request.");
    const items = list.map((raw) => itemOf(raw, scope.libraryID));
    const outside = items.filter((item) => !manager.allowed(scope, item));
    if (outside.length) {
      const where = scope.collection ? "collection \"" + scope.collection.name + "\"" : "library " + scope.libraryID;
      throw new ApiError(422, "item_outside_scope", "Not in " + where + ": " + outside.map((item) => item.key).join(", ") + ". Add it to the collection in Zotero first, or use the general queue.");
    }
    return items;
  }

  function describe(item, position) {
    const record = manager.getRecord(itemKey(item));
    let title = "", date = "";
    try { title = item.getField("title") || ""; } catch (e) {}
    try { date = item.getField("date") || ""; } catch (e) {}
    const year = (/\d{4}/.exec(String(date)) || [""])[0];
    const out = {
      key: item.key, libraryID: item.libraryID, itemID: item.id, title,
      creators: item.firstCreator || "", year, itemType: item.itemType || "",
      status: record.status, progress: record.progress,
    };
    if (position) out.position = position;
    return out;
  }

  function queueBody(scope) {
    const { order } = manager.getQueue(scope);
    const items = [];
    order.forEach((key) => { const item = manager.itemFor(key); if (item) items.push(describe(item, items.length + 1)); });
    return {
      scope: scope.collection
        ? { type: "collection", libraryID: scope.libraryID, collection: { key: scope.collection.key, name: scope.collection.name, path: collectionPath(scope.collection) } }
        : { type: "library", libraryID: scope.libraryID },
      expected: order.slice(),
      items,
    };
  }

  function positionOf(raw, length) {
    if (raw === "start" || raw === "first") return 1;
    if (raw == null || raw === "end" || raw === "last") return length + 1;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1) throw new ApiError(400, "bad_position", "\"position\" is a whole number from 1, or \"start\" / \"end\".");
    return n;
  }

  function nextOrder(order, body, scope) {
    const action = String(body.action || "");
    if (action === "clear") return [];
    const keys = itemsOf(body.items, scope).map(itemKey);
    if (action === "add") {
      const fresh = keys.filter((key) => !order.includes(key));
      const next = [...order, ...fresh];
      return body.position == null ? next : moveInQueue(next, keys, positionOf(body.position, order.length));
    }
    if (action === "remove") return order.filter((key) => !keys.includes(key));
    if (action === "move") {
      const missing = keys.filter((key) => !order.includes(key));
      if (missing.length) throw new ApiError(422, "item_not_queued", "Not in this queue: " + missing.join(", ") + ". Use \"add\".");
      if (body.position == null) throw new ApiError(400, "bad_position", "\"move\" needs a \"position\".");
      return moveInQueue(order, keys, positionOf(body.position, order.length));
    }
    if (action === "set") return [...new Set(keys)];
    throw new ApiError(400, "bad_action", "\"action\" is add, remove, move, set or clear.");
  }

  async function changeQueue(body) {
    const scope = scopeOf(body);
    const current = manager.getQueue(scope).order;
    const expected = Array.isArray(body.expected) ? body.expected.map(String) : current;
    const next = nextOrder(current, body, scope);
    const done = await manager.replaceQueue(scope, next, expected);
    if (!done) throw new ApiError(409, "queue_changed", "The queue changed since you read it. Read it again and retry.");
    return queueBody(scope);
  }

  async function changeStatus(body) {
    const scope = scopeOf(body);
    const items = itemsOf(body.items, { libraryID: scope.libraryID, id: "status" });
    const hasStatus = body.status != null, hasProgress = body.progress != null;
    if (!hasStatus && !hasProgress) throw new ApiError(400, "nothing_to_change", "Give \"status\" and/or \"progress\".");
    if (hasStatus && !STATUSES.includes(body.status)) throw new ApiError(400, "bad_status", "\"status\" is " + STATUSES.join(", ") + ".");
    const progress = hasProgress ? Number(body.progress) : null;
    if (hasProgress && !(progress >= 0 && progress <= 100)) throw new ApiError(400, "bad_progress", "\"progress\" is a number from 0 to 100.");
    if (hasStatus) await manager.setStatus(items, body.status);
    if (hasProgress) await manager.setProgress(items, progress);
    return { items: items.map((item) => describe(item)) };
  }

  async function search(params) {
    const scope = scopeOf(params);
    const q = String(params.get("q") || "").trim();
    if (!q) throw new ApiError(400, "query_required", "Add ?q= with words from the title, a creator or the year.");
    const limit = Math.max(1, Math.min(100, Number(params.get("limit")) || 25));
    const s = new Zotero.Search();
    s.libraryID = scope.libraryID;
    s.addCondition("quicksearch-titleCreatorYear", "contains", q);
    s.addCondition("itemType", "isNot", "attachment");
    s.addCondition("itemType", "isNot", "note");
    if (scope.collection) s.addCondition("collection", "is", scope.collection.key);
    const ids = await s.search();
    const items = (await Zotero.Items.getAsync(ids.slice(0, limit * 2))).map((item) => manager.reference(item)).filter(Boolean).slice(0, limit);
    const { positions } = manager.getQueue(scope);
    return { items: items.map((item) => ({ ...describe(item), queuePosition: positions.get(itemKey(item)) || null })) };
  }

  function collections(params) {
    const libraryID = libraryOf(params.get("library"));
    return {
      libraryID,
      collections: allCollections(libraryID).map((col) => ({
        key: col.key, name: col.name, path: collectionPath(col), parentKey: col.parentKey || null,
        queueLength: manager.getQueue({ id: collectionQueue(col), libraryID, collection: col }).order.length,
      })).sort((a, b) => a.path.localeCompare(b.path)),
      libraryQueueLength: manager.getQueue(manager.globalScope(libraryID)).order.length,
    };
  }

  // { method, path (after API_PATH), searchParams, headers, data } → { status, type, body }
  async function handle({ method, path = "", searchParams, headers, data }) {
    const params = searchParams || new URLSearchParams();
    const json = (status, body) => ({ status, type: "application/json", body: JSON.stringify(body) });
    try {
      if (path === "/help") return { status: 200, type: "text/plain; charset=utf-8", body: helpText(params.get("base") || "http://127.0.0.1:23119" + API_PATH) };
      const token = getToken();
      if (!token || !sameToken(requestToken(headers), token)) throw new ApiError(401, "unauthorized", "Missing or wrong token. Copy it from Zotero → Nodus → Settings → Local API.");
      if (!manager.enabled) throw new ApiError(409, "reading_disabled", "The Reading Manager is turned off in Nodus's Settings.");
      const body = data && typeof data === "object" ? data : {};
      if (method === "GET" && path === "") return json(200, { api: "nodus-reading", version, libraries: libraries(), statuses: STATUSES, help: API_PATH + "/help" });
      if (method === "GET" && path === "/collections") return json(200, collections(params));
      if (method === "GET" && path === "/search") return json(200, await search(params));
      if (method === "GET" && path === "/queue") return json(200, queueBody(scopeOf(params)));
      if (method === "POST" && path === "/queue") return json(200, await changeQueue(body));
      if (method === "POST" && path === "/status") return json(200, await changeStatus(body));
      if (method === "POST" && path === "/undo") {
        if (!manager.canUndo) throw new ApiError(409, "nothing_to_undo", "There is no reading change to undo.");
        await manager.undo();
        return json(200, { undone: true });
      }
      throw new ApiError(405, "method_not_allowed", method + " " + API_PATH + path + " is not a route; see " + API_PATH + "/help.");
    } catch (error) {
      if (error instanceof ApiError) return json(error.status, { error: error.code, message: error.message });
      try { Zotero.logError(error); } catch (e) {}
      return json(500, { error: "internal", message: String((error && error.message) || error) });
    }
  }

  return { handle };
}

// Puts the routes on Zotero's local server; returns a function that takes them off.
export function registerReadingApi(Zotero, api) {
  const paths = [];
  for (const route of API_ROUTES) {
    const path = API_PATH + route;
    const Endpoint = function () {};
    Endpoint.prototype = {
      supportedMethods: ["GET", "POST"],
      supportedDataTypes: ["application/json"],
      permitBookmarklet: false,
      // Web pages stay locked out: Zotero's server refuses browser requests unless an
      // endpoint opts in, and this one does not.
      allowRequestsFromUnsafeWebContent: false,
      init: async function (request) {
        const port = Number(Zotero.Prefs.get("httpServer.port")) || 23119;
        const params = request.searchParams || new URLSearchParams();
        if (route === "/help") params.set("base", "http://127.0.0.1:" + port + API_PATH);
        const res = await api.handle({ method: request.method, path: route, searchParams: params, headers: request.headers, data: request.data });
        return [res.status, res.type, res.body];
      },
    };
    Zotero.Server.Endpoints[path] = Endpoint;
    paths.push(path);
  }
  return () => { for (const path of paths) { try { delete Zotero.Server.Endpoints[path]; } catch (e) {} } };
}
