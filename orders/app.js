/* Orderly — client-side order & delivery tracker.
   All data lives in localStorage. Nothing is uploaded. */

'use strict';

/* ------------------------------------------------------------------ *
 * State & persistence
 * ------------------------------------------------------------------ */

const STORE_KEY = 'orderly.v1';

const state = load();

function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) return JSON.parse(raw);
  } catch (e) { /* fall through to seed */ }
  return seed();
}

function seed() {
  const listId = uid();
  return {
    version: 1,
    activeView: 'deliveries',
    activeListId: listId,
    lists: [{ id: listId, name: 'Shopping list', items: [] }],
    customVendors: [],
  };
}

function save() {
  localStorage.setItem(STORE_KEY, JSON.stringify(state));
}

function uid() {
  return 'x' + Math.random().toString(36).slice(2, 10);
}

/* ------------------------------------------------------------------ *
 * Email parsing — extract vendor, delivery date, order #, total
 * ------------------------------------------------------------------ */

// Built-in retailers. Keys are matched against the email's sender domain and
// body (lowercased, no spaces), so they mirror common domain spellings.
// Orderly also learns vendors you confirm — see learnVendor().
const KNOWN_VENDORS = [
  // Marketplaces & big box
  ['amazon', 'Amazon'], ['walmart', 'Walmart'], ['target', 'Target'],
  ['ebay', 'eBay'], ['etsy', 'Etsy'], ['costco', 'Costco'], ['samsclub', "Sam's Club"],
  ['shein', 'SHEIN'], ['temu', 'Temu'], ['aliexpress', 'AliExpress'],
  ['alibaba', 'Alibaba'], ['mercari', 'Mercari'], ['poshmark', 'Poshmark'],
  ['wish', 'Wish'], ['overstock', 'Overstock'], ['bjs', "BJ's"],
  // Electronics
  ['bestbuy', 'Best Buy'], ['newegg', 'Newegg'], ['apple', 'Apple'],
  ['microcenter', 'Micro Center'], ['bhphotovideo', 'B&H Photo'], ['bhphoto', 'B&H Photo'],
  ['samsung', 'Samsung'], ['dell', 'Dell'], ['lenovo', 'Lenovo'], ['hp', 'HP'],
  ['gamestop', 'GameStop'], ['microsoft', 'Microsoft'], ['sony', 'Sony'],
  // Home & furniture
  ['homedepot', 'The Home Depot'], ['lowes', "Lowe's"], ['wayfair', 'Wayfair'],
  ['ikea', 'IKEA'], ['williams-sonoma', 'Williams-Sonoma'], ['potterybarn', 'Pottery Barn'],
  ['westelm', 'West Elm'], ['crateandbarrel', 'Crate & Barrel'], ['cb2', 'CB2'],
  ['bedbathandbeyond', 'Bed Bath & Beyond'], ['containerstore', 'The Container Store'],
  ['acehardware', 'Ace Hardware'], ['harborfreight', 'Harbor Freight'],
  // Fashion & apparel
  ['nike', 'Nike'], ['adidas', 'Adidas'], ['nordstrom', 'Nordstrom'],
  ['macys', "Macy's"], ['zappos', 'Zappos'], ['gap', 'Gap'], ['oldnavy', 'Old Navy'],
  ['uniqlo', 'Uniqlo'], ['hm', 'H&M'], ['zara', 'Zara'], ['asos', 'ASOS'],
  ['jcrew', 'J.Crew'], ['bananarepublic', 'Banana Republic'], ['lululemon', 'Lululemon'],
  ['urbanoutfitters', 'Urban Outfitters'], ['anthropologie', 'Anthropologie'],
  ['nordstromrack', 'Nordstrom Rack'], ['kohls', "Kohl's"], ['jcpenney', 'JCPenney'],
  ['victoriassecret', "Victoria's Secret"], ['abercrombie', 'Abercrombie & Fitch'],
  ['footlocker', 'Foot Locker'], ['shoecarnival', 'Shoe Carnival'], ['dsw', 'DSW'],
  // Beauty
  ['sephora', 'Sephora'], ['ulta', 'Ulta'], ['glossier', 'Glossier'],
  ['theordinary', 'The Ordinary'], ['fentybeauty', 'Fenty Beauty'],
  // Sports & outdoors
  ['rei', 'REI'], ['dickssportinggoods', "Dick's Sporting Goods"], ['dicks', "Dick's Sporting Goods"],
  ['academy', 'Academy Sports'], ['backcountry', 'Backcountry'], ['patagonia', 'Patagonia'],
  ['underarmour', 'Under Armour'], ['columbia', 'Columbia'],
  // Pets
  ['chewy', 'Chewy'], ['petco', 'Petco'], ['petsmart', 'PetSmart'],
  // Office, craft, books
  ['staples', 'Staples'], ['officedepot', 'Office Depot'], ['michaels', 'Michaels'],
  ['joann', 'JOANN'], ['hobbylobby', 'Hobby Lobby'], ['barnesandnoble', 'Barnes & Noble'],
  ['booksamillion', 'Books-A-Million'], ['etsy', 'Etsy'],
  // Pharmacy & grocery
  ['cvs', 'CVS'], ['walgreens', 'Walgreens'], ['riteaid', 'Rite Aid'],
  ['kroger', 'Kroger'], ['safeway', 'Safeway'], ['publix', 'Publix'],
  ['wholefoods', 'Whole Foods'], ['traderjoes', "Trader Joe's"], ['aldi', 'ALDI'],
  ['thrivemarket', 'Thrive Market'], ['iherb', 'iHerb'], ['vitacost', 'Vitacost'],
  // Food & grocery delivery
  ['instacart', 'Instacart'], ['doordash', 'DoorDash'], ['grubhub', 'Grubhub'],
  ['ubereats', 'Uber Eats'], ['hellofresh', 'HelloFresh'], ['blueapron', 'Blue Apron'],
  // Auto & specialty
  ['autozone', 'AutoZone'], ['oreillyauto', "O'Reilly Auto Parts"], ['advanceautoparts', 'Advance Auto Parts'],
  ['rockauto', 'RockAuto'], ['tirerack', 'Tire Rack'], ['grainger', 'Grainger'],
  ['mcmaster', 'McMaster-Carr'], ['uline', 'Uline'], ['shopify', 'Shopify'],
];

// Built-in retailers plus vendors Orderly has learned from your saved orders.
function vendorList() {
  const custom = (state.customVendors || []).map((v) => [v.key, v.name]);
  return KNOWN_VENDORS.concat(custom);
}

// Remember a vendor the user confirmed, so future emails auto-detect it.
function learnVendor(name) {
  const clean = (name || '').trim();
  if (clean.length < 3) return;
  const key = clean.toLowerCase();
  if (!state.customVendors) state.customVendors = [];
  // Skip if a built-in or learned entry already covers it.
  const knownKeys = KNOWN_VENDORS.map((v) => v[0]);
  const compact = key.replace(/[^a-z0-9]/g, '');
  if (knownKeys.includes(compact) || knownKeys.includes(key)) return;
  if (state.customVendors.some((v) => v.key === key)) return;
  state.customVendors.push({ key, name: clean });
  save();
}

const MONTHS = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3,
  may: 4, jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7, sep: 8, sept: 8,
  september: 8, oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11,
};

const DELIVERY_KEYWORDS = [
  'estimated delivery', 'expected delivery', 'delivery date', 'arriving by',
  'arriving', 'arrives by', 'arrives on', 'arrives', 'arrive by', 'get it by',
  'delivered by', 'deliver by', 'expected by', 'expected to arrive',
  'estimated arrival', 'estimated to arrive', 'delivery estimate', 'eta',
];

// Parse a raw email into structured fields. Each field carries a
// confidence: 'found' (matched a strong signal), 'guess' (heuristic),
// or 'missing'.
function parseEmail(text) {
  const lower = text.toLowerCase();
  return {
    vendor: parseVendor(text, lower),
    estDelivery: parseDeliveryDate(text, lower),
    orderNumber: parseOrderNumber(text),
    total: parseTotal(text, lower),
  };
}

function parseVendor(text, lower) {
  const vendors = vendorList();
  // 1) Strong: known vendor in a "From:" line or sender domain.
  const fromLine = (text.match(/^\s*from:.*$/im) || [''])[0].toLowerCase();
  for (const [key, name] of vendors) {
    if (fromLine.includes(key)) return { value: name, confidence: 'found' };
  }
  // 2) Strong-ish: "from <Vendor>" / "your <Vendor> order" phrasing.
  const phrase = text.match(/(?:order (?:confirmation|confirmed|placed|shipped)?\s*from|thanks for (?:your order|shopping) (?:at|with)|your)\s+([A-Z][A-Za-z0-9&.'\- ]{1,30}?)\s+(?:order|purchase|store)/);
  if (phrase) {
    const v = phrase[1].trim();
    if (v.length > 1 && !/^(your|the|this|an|a)$/i.test(v)) {
      return { value: titleCase(v), confidence: 'guess' };
    }
  }
  // 3) Any known vendor anywhere in the body.
  for (const [key, name] of vendors) {
    if (lower.includes(key)) return { value: name, confidence: 'guess' };
  }
  // 4) Fall back to the sender domain, if present.
  const domain = text.match(/@([a-z0-9.-]+)\.[a-z]{2,}/i);
  if (domain) {
    const d = domain[1].split('.').pop();
    if (d && !/^(gmail|yahoo|outlook|hotmail|icloud|mail|email|me)$/i.test(d)) {
      return { value: titleCase(d), confidence: 'guess' };
    }
  }
  return { value: '', confidence: 'missing' };
}

function parseDeliveryDate(text, lower) {
  // Look for a date appearing soon after a delivery keyword.
  let best = null;
  for (const kw of DELIVERY_KEYWORDS) {
    let from = 0;
    while (true) {
      const idx = lower.indexOf(kw, from);
      if (idx === -1) break;
      from = idx + kw.length;
      const window = text.slice(idx, idx + kw.length + 70);
      const found = findDate(window);
      if (found) {
        // Prefer the earliest sensible (future-ish) date.
        if (!best || found.date < best.date) best = found;
      }
    }
    if (best) break; // earliest keyword tier wins; keep it simple
  }
  if (best) return { value: best.iso, display: best.display, confidence: 'found', date: best.date };

  // No keyword context — grab the first plausible future date in the email.
  const any = findDate(text, true);
  if (any) return { value: any.iso, display: any.display, confidence: 'guess', date: any.date };
  return { value: '', display: '', confidence: 'missing' };
}

// Find the first date inside a chunk of text. Supports:
//   "June 26", "June 26, 2026", "Thu, Jun 26", "6/26/2026", "6/26",
//   "2026-06-26", and ranges like "June 26 - 28" / "Jun 26-Jul 2" (takes the later end).
function findDate(chunk, futureOnly) {
  const candidates = [];

  // Month name forms (with optional range end).
  const re1 = /\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:\s*(?:-|–|to|through)\s*(?:([A-Za-z]{3,9})\.?\s+)?(\d{1,2}))?(?:,?\s+(\d{4}))?/g;
  let m;
  while ((m = re1.exec(chunk))) {
    const mo = MONTHS[m[1].toLowerCase()];
    if (mo === undefined) continue;
    // If a range end exists, use the later end as the conservative ETA.
    let month = mo, day = parseInt(m[2], 10);
    if (m[4]) {
      const endMonth = m[3] ? MONTHS[m[3].toLowerCase()] : mo;
      if (endMonth !== undefined) { month = endMonth; day = parseInt(m[4], 10); }
    }
    const year = m[5] ? parseInt(m[5], 10) : inferYear(month, day);
    pushDate(candidates, year, month, day, chunk, m.index, m[0]);
  }

  // Numeric M/D/Y or M/D.
  const re2 = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g;
  while ((m = re2.exec(chunk))) {
    const month = parseInt(m[1], 10) - 1;
    const day = parseInt(m[2], 10);
    if (month < 0 || month > 11 || day < 1 || day > 31) continue;
    let year = m[3] ? parseInt(m[3], 10) : inferYear(month, day);
    if (year < 100) year += 2000;
    pushDate(candidates, year, month, day, chunk, m.index, m[0]);
  }

  // ISO Y-M-D.
  const re3 = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g;
  while ((m = re3.exec(chunk))) {
    pushDate(candidates, parseInt(m[1], 10), parseInt(m[2], 10) - 1, parseInt(m[3], 10), chunk, m.index, m[0]);
  }

  if (!candidates.length) return null;
  candidates.sort((a, b) => a.pos - b.pos);
  if (futureOnly) {
    const today = startOfDay(new Date());
    const future = candidates.filter((c) => c.date >= today);
    if (future.length) { future.sort((a, b) => a.date - b.date); return future[0]; }
  }
  return candidates[0];
}

function pushDate(arr, year, month, day, chunk, pos, matched) {
  const date = new Date(year, month, day);
  if (isNaN(date) || date.getMonth() !== month || date.getDate() !== day) return;
  arr.push({ date, iso: toISO(date), display: formatDate(date), pos, matched });
}

// If no year is given, pick whichever of this/next year keeps the date
// from being far in the past (handles Dec→Jan rollover).
function inferYear(month, day) {
  const now = new Date();
  const y = now.getFullYear();
  const candidate = new Date(y, month, day);
  if (candidate < startOfDay(now) && monthsDiff(candidate, now) > 6) return y + 1;
  return y;
}

function monthsDiff(a, b) {
  return Math.abs((b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth()));
}

function parseOrderNumber(text) {
  // Require an explicit "# / number / no / id" marker after the keyword so we
  // don't grab the word "Confirmation" or the tail of "confirmed".
  const m = text.match(/\b(?:order|confirmation|conf|po)\s*(?:#|no\.?|number|num\.?|id)\s*[:#]?\s*([A-Z0-9][A-Z0-9-]{3,})/i);
  if (m) return { value: m[1], confidence: 'found' };
  return { value: '', confidence: 'missing' };
}

function parseTotal(text, lower) {
  const m = text.match(/(?:order\s+total|grand\s+total|total\s+(?:charged|paid|amount)?|amount\s+(?:charged|due)?|you\s+paid)\s*[:]?\s*\$?\s*([\d,]+\.\d{2})/i);
  if (m) return { value: '$' + m[1], confidence: 'found' };
  const any = text.match(/\$\s?([\d,]+\.\d{2})/);
  if (any) return { value: '$' + any[1], confidence: 'guess' };
  return { value: '', confidence: 'missing' };
}

/* ------------------------------------------------------------------ *
 * Date helpers
 * ------------------------------------------------------------------ */

function startOfDay(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
function toISO(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function fromISO(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
function formatDate(d) {
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}
function daysUntil(iso) {
  const today = startOfDay(new Date());
  return Math.round((fromISO(iso) - today) / 86400000);
}
function titleCase(s) {
  return s.replace(/\w\S*/g, (w) => w.charAt(0).toUpperCase() + w.slice(1));
}

/* ------------------------------------------------------------------ *
 * Data operations
 * ------------------------------------------------------------------ */

function activeList() { return state.lists.find((l) => l.id === state.activeListId); }

function allItems() {
  return state.lists.flatMap((l) => l.items.map((it) => ({ ...it, listName: l.name, listId: l.id })));
}

function addList(name) {
  const list = { id: uid(), name: name || 'New list', items: [] };
  state.lists.push(list);
  state.activeListId = list.id;
  state.activeView = 'list';
  save();
}

function deleteList(id) {
  state.lists = state.lists.filter((l) => l.id !== id);
  if (state.activeListId === id) {
    state.activeListId = state.lists[0] ? state.lists[0].id : null;
    state.activeView = state.lists[0] ? 'list' : 'deliveries';
  }
  save();
}

function addItem(listId, data) {
  const list = state.lists.find((l) => l.id === listId);
  if (!list) return;
  list.items.unshift({
    id: uid(),
    name: data.name,
    qty: data.qty || 1,
    store: data.store || '',
    url: data.url || '',
    price: data.price || '',
    note: data.note || '',
    status: 'todo',
    order: null, // { vendor, estDelivery, estDisplay, orderNumber, total, addedAt }
  });
  save();
}

function findItem(id) {
  for (const l of state.lists) {
    const it = l.items.find((i) => i.id === id);
    if (it) return { item: it, list: l };
  }
  return null;
}

function deleteItem(id) {
  for (const l of state.lists) {
    const i = l.items.findIndex((it) => it.id === id);
    if (i !== -1) { l.items.splice(i, 1); save(); return; }
  }
}

function setStatus(id, status) {
  const found = findItem(id);
  if (found) { found.item.status = status; save(); }
}

// Attach a parsed order to an item (or create a standalone item for it).
function applyOrder(targetListId, targetItemId, order, newItemName) {
  let item;
  if (targetItemId) {
    const found = findItem(targetItemId);
    item = found && found.item;
  }
  if (!item) {
    const list = state.lists.find((l) => l.id === targetListId) || activeList() || state.lists[0];
    item = {
      id: uid(), name: newItemName || order.vendor || 'Order', qty: 1,
      store: order.vendor || '', url: '', price: order.total || '', note: '',
      status: 'todo', order: null,
    };
    list.items.unshift(item);
  }
  item.order = order;
  item.status = 'ordered';
  save();
  return item;
}

/* ------------------------------------------------------------------ *
 * Rendering
 * ------------------------------------------------------------------ */

const content = document.getElementById('content');
const listsNav = document.getElementById('lists-nav');

function render() {
  renderSidebar();
  if (state.activeView === 'deliveries') renderDeliveries();
  else renderList();
}

function renderSidebar() {
  // Deliveries count = items with an order that isn't delivered.
  const pending = allItems().filter((i) => i.order && i.status !== 'delivered').length;
  document.getElementById('nav-deliveries-count').textContent = pending;

  document.querySelectorAll('.nav-item[data-view]').forEach((b) => {
    b.classList.toggle('active', state.activeView === 'deliveries' && b.dataset.view === 'deliveries');
  });

  listsNav.innerHTML = '';
  for (const list of state.lists) {
    const btn = document.createElement('button');
    btn.className = 'nav-item' + (state.activeView === 'list' && state.activeListId === list.id ? ' active' : '');
    const open = list.items.filter((i) => i.status !== 'delivered').length;
    btn.innerHTML = `<span class="nav-label"></span><span class="nav-count">${open}</span>`;
    btn.querySelector('.nav-label').textContent = list.name;
    btn.addEventListener('click', () => { state.activeView = 'list'; state.activeListId = list.id; save(); render(); });
    listsNav.appendChild(btn);
  }
}

function renderList() {
  const list = activeList();
  if (!list) { content.innerHTML = '<div class="empty"><h3>No list selected</h3><p>Create a list to get started.</p></div>'; return; }

  content.innerHTML = '';

  // Header with editable title.
  const head = el('div', 'view-head');
  const titleWrap = el('div');
  const h2 = el('h2'); h2.textContent = list.name; h2.title = 'Click to rename'; h2.style.cursor = 'pointer';
  h2.addEventListener('click', () => renameList(list));
  const sub = el('div', 'sub');
  const counts = list.items.reduce((a, i) => { a[i.status] = (a[i.status] || 0) + 1; return a; }, {});
  sub.textContent = `${list.items.length} item${list.items.length === 1 ? '' : 's'} · ${counts.todo || 0} to order · ${counts.ordered || 0} ordered · ${counts.delivered || 0} delivered`;
  titleWrap.append(h2, sub);
  const actions = el('div', 'view-head-actions');
  const del = btn('Delete list', 'ghost small danger', () => {
    if (confirm(`Delete "${list.name}" and its ${list.items.length} item(s)?`)) { deleteList(list.id); render(); }
  });
  actions.append(del);
  head.append(titleWrap, actions);
  content.append(head);

  // Add-item form.
  content.append(buildAddItemForm(list));

  // Items.
  if (!list.items.length) {
    content.append(emptyState('Nothing here yet', 'Add the things you need to order using the form above. When a confirmation email arrives, use “Add from email” and Orderly will fill in where it shipped from and when it arrives.'));
    return;
  }
  const wrap = el('div', 'items');
  for (const item of list.items) wrap.append(itemCard(item));
  content.append(wrap);
}

function buildAddItemForm(list) {
  const form = el('form', 'add-item');
  form.innerHTML = `
    <div class="fld"><label>Item</label><input type="text" name="name" placeholder="What do you need?" required /></div>
    <div class="fld"><label>Qty</label><input type="number" name="qty" min="1" value="1" /></div>
    <div class="fld"><label>Where to buy</label><input type="text" name="store" placeholder="Store or site" /></div>
    <div class="fld"><label>Est. price</label><input type="text" name="price" placeholder="$" /></div>
    <div class="fld"><button type="submit">Add</button></div>
  `;
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const name = (fd.get('name') || '').trim();
    if (!name) return;
    addItem(list.id, {
      name, qty: parseInt(fd.get('qty'), 10) || 1,
      store: (fd.get('store') || '').trim(), price: (fd.get('price') || '').trim(),
    });
    form.reset();
    form.querySelector('[name=qty]').value = 1;
    render();
    form.querySelector('[name=name]').focus();
  });
  return form;
}

function itemCard(item) {
  const card = el('div', `item status-${item.status}`);

  const main = el('div', 'item-main');
  const name = el('div', 'item-name' + (item.status === 'delivered' ? ' done' : ''));
  name.append(document.createTextNode(item.name));
  if (item.qty && item.qty > 1) { const q = el('span', 'muted'); q.textContent = `×${item.qty}`; name.append(q); }
  main.append(name);

  const meta = el('div', 'item-meta');
  if (item.store) { const s = el('span'); s.textContent = item.store; meta.append(s); }
  if (item.price) { const p = el('span'); p.textContent = item.price; meta.append(p); }
  if (item.url) { const a = document.createElement('a'); a.href = item.url; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'link'; meta.append(a); }
  if (meta.children.length) main.append(meta);
  if (item.note) { const n = el('div', 'item-note'); n.textContent = item.note; main.append(n); }

  if (item.order) main.append(orderBadge(item.order));

  // Actions column.
  const actions = el('div', 'item-actions');
  const pill = el('span', `pill ${item.status}`);
  pill.textContent = item.status === 'todo' ? 'To order' : item.status === 'ordered' ? 'Ordered' : 'Delivered';
  actions.append(pill);

  const row = el('div', 'row');
  if (item.status === 'todo') {
    row.append(btn('Mark ordered', 'ghost small', () => { setStatus(item.id, 'ordered'); render(); }));
  } else if (item.status === 'ordered') {
    row.append(btn('Mark delivered', 'ghost small', () => { setStatus(item.id, 'delivered'); render(); }));
  } else {
    row.append(btn('Reopen', 'ghost small', () => { setStatus(item.id, 'todo'); render(); }));
  }
  row.append(btn('✕', 'ghost small', () => { if (confirm(`Delete "${item.name}"?`)) { deleteItem(item.id); render(); } }));
  actions.append(row);

  card.append(main, actions);
  return card;
}

function orderBadge(order) {
  const b = el('div', 'order-badge');
  const add = (k, v) => { const kk = el('span', 'k'); kk.textContent = k; const vv = el('span', 'v'); vv.textContent = v; b.append(kk, vv); };
  if (order.vendor) add('From', order.vendor);
  if (order.estDelivery) {
    const d = daysUntil(order.estDelivery);
    const when = order.estDisplay + (d >= 0 ? `  (${d === 0 ? 'today' : d === 1 ? 'tomorrow' : 'in ' + d + ' days'})` : '');
    add('Arrives', when);
  }
  if (order.orderNumber) add('Order #', order.orderNumber);
  if (order.total) add('Total', order.total);
  return b;
}

function renderDeliveries() {
  content.innerHTML = '';
  const head = el('div', 'view-head');
  const tw = el('div');
  const h2 = el('h2'); h2.textContent = 'Deliveries';
  const sub = el('div', 'sub'); sub.textContent = 'Everything you’ve ordered, sorted by when it should arrive.';
  tw.append(h2, sub);
  head.append(tw);
  content.append(head);

  const pending = allItems().filter((i) => i.order && i.status !== 'delivered');

  if (!pending.length) {
    content.append(emptyState('No deliveries to track yet', 'When you place an order, click “Add from email” at the top and paste the confirmation. Orderly reads the vendor and estimated delivery date and lists it here with a countdown.'));
    return;
  }

  // Sort: known dates ascending first, unknown dates last.
  pending.sort((a, b) => {
    const da = a.order.estDelivery, db = b.order.estDelivery;
    if (da && db) return da < db ? -1 : da > db ? 1 : 0;
    if (da) return -1;
    if (db) return 1;
    return 0;
  });

  // Group by timeframe.
  const groups = { Late: [], Today: [], 'This week': [], Later: [], 'No date yet': [] };
  for (const i of pending) {
    if (!i.order.estDelivery) { groups['No date yet'].push(i); continue; }
    const d = daysUntil(i.order.estDelivery);
    if (d < 0) groups.Late.push(i);
    else if (d === 0) groups.Today.push(i);
    else if (d <= 7) groups['This week'].push(i);
    else groups.Later.push(i);
  }

  const wrap = el('div', 'delivery-groups');
  for (const [label, items] of Object.entries(groups)) {
    if (!items.length) continue;
    const g = el('div', 'delivery-group');
    const h3 = el('h3'); h3.textContent = `${label} (${items.length})`; g.append(h3);
    for (const i of items) g.append(deliveryRow(i));
    wrap.append(g);
  }
  content.append(wrap);
}

function deliveryRow(item) {
  const row = el('div', 'delivery');
  const o = item.order;

  // ETA chip.
  const chip = el('div', 'eta-chip');
  if (o.estDelivery) {
    const d = fromISO(o.estDelivery);
    const days = daysUntil(o.estDelivery);
    chip.classList.add(days < 0 ? 'past' : days <= 2 ? 'soon' : '');
    chip.innerHTML = `<div class="d">${d.getDate()}</div><div class="m">${d.toLocaleDateString(undefined, { month: 'short' })}</div>`;
  } else {
    chip.classList.add('unknown');
    chip.innerHTML = `<div class="d">?</div><div class="m">TBD</div>`;
  }
  row.append(chip);

  const info = el('div', 'delivery-info');
  const vendor = el('div', 'vendor'); vendor.textContent = o.vendor || 'Order placed';
  const what = el('div', 'what');
  const bits = [item.name];
  if (item.listName) bits.push('· ' + item.listName);
  if (o.orderNumber) bits.push('· #' + o.orderNumber);
  what.textContent = bits.join(' ');
  info.append(vendor, what);
  row.append(info);

  const right = el('div');
  const cd = el('div', 'countdown');
  if (o.estDelivery) {
    const days = daysUntil(o.estDelivery);
    cd.classList.toggle('soon', days >= 0 && days <= 2);
    if (days < 0) cd.innerHTML = `<strong>${-days}d late?</strong><br>${o.estDisplay}`;
    else if (days === 0) cd.innerHTML = `<strong>Today</strong><br>${o.estDisplay}`;
    else if (days === 1) cd.innerHTML = `<strong>Tomorrow</strong><br>${o.estDisplay}`;
    else cd.innerHTML = `<strong>in ${days} days</strong><br>${o.estDisplay}`;
  } else {
    cd.innerHTML = `<span class="muted">No ETA found</span>`;
  }
  right.append(cd);
  const mark = btn('Delivered', 'ghost small', () => { setStatus(item.id, 'delivered'); render(); });
  mark.style.marginTop = '8px';
  right.append(mark);
  row.append(right);
  return row;
}

/* ------------------------------------------------------------------ *
 * Email modal flow
 * ------------------------------------------------------------------ */

const emailModal = document.getElementById('email-modal');
const emailInput = document.getElementById('email-input');
const parsedFields = document.getElementById('parsed-fields');

function openEmailModal() {
  emailInput.value = '';
  parsedFields.innerHTML = '<p class="muted empty-note">Paste an email and press <strong>Read email</strong>. You can edit anything before saving.</p>';
  emailModal.classList.remove('hidden');
  emailInput.focus();
}
function closeEmailModal() { emailModal.classList.add('hidden'); }

function doParse() {
  const text = emailInput.value.trim();
  if (!text) { toast('Paste an email first'); return; }
  const parsed = parseEmail(text);
  renderParsed(parsed);
}

function renderParsed(p) {
  parsedFields.innerHTML = '';

  const field = (label, value, conf, opts = {}) => {
    const row = el('div', 'form-row');
    const lab = el('label');
    lab.textContent = label;
    const tag = el('span', 'confidence ' + (conf === 'found' ? 'found' : conf === 'guess' ? 'guess' : 'missing'));
    tag.textContent = conf === 'found' ? 'detected' : conf === 'guess' ? 'best guess' : 'not found';
    lab.append(tag);
    const input = document.createElement(opts.type === 'date' ? 'input' : 'input');
    input.type = opts.type || 'text';
    input.value = value || '';
    input.dataset.key = opts.key;
    if (opts.placeholder) input.placeholder = opts.placeholder;
    row.append(lab, input);
    return row;
  };

  parsedFields.append(field('Vendor / where ordered', p.vendor.value, p.vendor.confidence, { key: 'vendor', placeholder: 'e.g. Amazon' }));
  parsedFields.append(field('Estimated delivery', p.estDelivery.value, p.estDelivery.confidence, { key: 'estDelivery', type: 'date' }));
  parsedFields.append(field('Order number', p.orderNumber.value, p.orderNumber.confidence, { key: 'orderNumber' }));
  parsedFields.append(field('Order total', p.total.value, p.total.confidence, { key: 'total', placeholder: '$' }));

  // Linking control: attach to existing item or create new.
  const linkRow = el('div', 'form-row');
  const lab = el('label'); lab.textContent = 'Apply to'; linkRow.append(lab);
  const select = document.createElement('select');
  select.id = 'link-select';
  const optNew = document.createElement('option');
  optNew.value = '__new__'; optNew.textContent = '➕ New item in current list';
  select.append(optNew);
  for (const it of allItems()) {
    if (it.status === 'delivered') continue;
    const o = document.createElement('option');
    o.value = it.id;
    o.textContent = `${it.name} — ${it.listName}` + (it.order ? ' (has order)' : '');
    // Pre-select an item whose name resembles the vendor or is still "to order".
    select.append(o);
  }
  linkRow.append(select);
  parsedFields.append(linkRow);

  // New-item name (shown when "new" selected).
  const nameRow = el('div', 'form-row');
  const nlab = el('label'); nlab.textContent = 'New item name'; nameRow.append(nlab);
  const nameInput = document.createElement('input');
  nameInput.type = 'text'; nameInput.id = 'new-item-name';
  nameInput.value = p.vendor.value ? `${p.vendor.value} order` : 'Order';
  nameRow.append(nameInput);
  parsedFields.append(nameRow);
  select.addEventListener('change', () => { nameRow.style.display = select.value === '__new__' ? '' : 'none'; });

  // Save button.
  const saveRow = el('div', 'form-row');
  saveRow.style.marginTop = '16px';
  const saveBtn = btn('Save order', '', () => saveParsedOrder());
  saveRow.append(saveBtn);
  parsedFields.append(saveRow);
}

function saveParsedOrder() {
  const get = (k) => { const el = parsedFields.querySelector(`[data-key="${k}"]`); return el ? el.value.trim() : ''; };
  const estDelivery = get('estDelivery');
  let estDisplay = '';
  if (estDelivery) { try { estDisplay = formatDate(fromISO(estDelivery)); } catch (e) {} }

  const order = {
    vendor: get('vendor'),
    estDelivery,
    estDisplay,
    orderNumber: get('orderNumber'),
    total: get('total'),
    addedAt: toISO(new Date()),
  };

  if (order.vendor) learnVendor(order.vendor);

  const select = document.getElementById('link-select');
  const target = select.value;
  if (target === '__new__') {
    const name = (document.getElementById('new-item-name').value || '').trim();
    applyOrder(state.activeListId, null, order, name);
  } else {
    applyOrder(null, target, order, null);
  }

  closeEmailModal();
  state.activeView = 'deliveries';
  save();
  render();
  toast('Order saved' + (order.estDisplay ? ` — arrives ${order.estDisplay}` : ''));
}

/* ------------------------------------------------------------------ *
 * Small UI helpers (DOM, modals, toast)
 * ------------------------------------------------------------------ */

function el(tag, cls) { const e = document.createElement(tag); if (cls) e.className = cls; return e; }
function btn(label, cls, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  if (cls) b.className = cls;
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}
function emptyState(title, body) {
  const e = el('div', 'empty');
  const h = el('h3'); h.textContent = title;
  const p = el('p'); p.textContent = body;
  e.append(h, p);
  return e;
}

let toastTimer = null;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 2600);
}

// Generic prompt modal for renaming / creating lists.
const promptModal = document.getElementById('prompt-modal');
function promptInput(title, label, value, onOk) {
  document.getElementById('prompt-title').textContent = title;
  const body = document.getElementById('prompt-body');
  body.innerHTML = `<div class="form-row"><label>${label}</label><input type="text" id="prompt-field" value=""></div>`;
  const field = document.getElementById('prompt-field');
  field.value = value || '';
  promptModal.classList.remove('hidden');
  field.focus(); field.select();

  const ok = document.getElementById('prompt-ok');
  const cancel = document.getElementById('prompt-cancel');
  const close = document.getElementById('prompt-close');
  const done = () => { promptModal.classList.add('hidden'); ok.onclick = null; field.onkeydown = null; };
  const submit = () => { const v = field.value.trim(); done(); if (v) onOk(v); };
  ok.onclick = submit;
  cancel.onclick = done;
  close.onclick = done;
  field.onkeydown = (e) => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') done(); };
}

function renameList(list) {
  promptInput('Rename list', 'List name', list.name, (v) => { list.name = v; save(); render(); });
}

/* ------------------------------------------------------------------ *
 * Export / import
 * ------------------------------------------------------------------ */

function exportBackup() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = 'orderly-backup.json';
  a.click();
  URL.revokeObjectURL(url);
}

function importBackup(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      if (!data.lists || !Array.isArray(data.lists)) throw new Error('bad file');
      Object.assign(state, data);
      save();
      render();
      toast('Backup imported');
    } catch (e) { toast('Could not read that file'); }
  };
  reader.readAsText(file);
}

/* ------------------------------------------------------------------ *
 * Wiring
 * ------------------------------------------------------------------ */

document.querySelector('.nav-item[data-view="deliveries"]').addEventListener('click', () => {
  state.activeView = 'deliveries'; save(); render();
});
document.getElementById('add-list-btn').addEventListener('click', () => {
  promptInput('New list', 'List name', '', (v) => { addList(v); render(); });
});
document.getElementById('paste-email-btn').addEventListener('click', openEmailModal);
document.getElementById('email-close').addEventListener('click', closeEmailModal);
document.getElementById('email-parse-btn').addEventListener('click', doParse);
document.getElementById('email-clear-btn').addEventListener('click', () => { emailInput.value = ''; emailInput.focus(); });
emailModal.addEventListener('click', (e) => { if (e.target === emailModal) closeEmailModal(); });

document.getElementById('export-btn').addEventListener('click', exportBackup);
document.getElementById('import-btn').addEventListener('click', () => document.getElementById('import-input').click());
document.getElementById('import-input').addEventListener('change', (e) => { if (e.target.files[0]) importBackup(e.target.files[0]); e.target.value = ''; });

document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeEmailModal(); });

render();
