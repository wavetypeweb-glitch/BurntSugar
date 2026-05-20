const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { MongoClient } = require('mongodb');

function loadLocalEnv() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;

  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  lines.forEach(line => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return;

    const equalsIndex = trimmed.indexOf('=');
    if (equalsIndex === -1) return;

    const key = trimmed.slice(0, equalsIndex).trim();
    const value = trimmed.slice(equalsIndex + 1).trim().replace(/^['"]|['"]$/g, '');
    if (key && process.env[key] === undefined) process.env[key] = value;
  });
}

loadLocalEnv();

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = __dirname;
const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'burnt-sugar-db.json');
const DIRECT_UPI_ID = process.env.DIRECT_UPI_ID || 'akshay.deshpande@fam';
const MONGODB_URI = process.env.MONGODB_URI || '';
const MONGODB_DB = process.env.MONGODB_DB || 'bruntsugar';
const APP_STATE_ID = 'main';
const OTP_TTL_MINUTES = 10;
const SESSION_TTL_DAYS = 30;
const OTP_SECRET = process.env.OTP_SECRET || process.env.RAZORPAY_KEY_SECRET || 'bruntsugar-dev-secret';

let mongoClientPromise = null;
const orderEventClients = new Map();

const defaultItems = [
  { id: 'plain-croissant', name: 'Plain Croissant', category: 'Signature', price: 180, stock: 48, status: 'active' },
  { id: 'pain-au-chocolat', name: 'Pain au Chocolat', category: 'Bestseller', price: 220, stock: 36, status: 'active' },
  { id: 'almond-danish', name: 'Almond Danish', category: 'Seasonal', price: 250, stock: 28, status: 'active' },
  { id: 'cinnamon-knot', name: 'Cinnamon Knot', category: 'Fan Favourite', price: 190, stock: 42, status: 'active' },
  { id: 'cafe-eclair', name: 'Cafe Eclair', category: 'Morning Special', price: 320, stock: 12, status: 'active' },
  { id: 'fruit-tart', name: 'Fruit Tart', category: 'Weekend Only', price: 380, stock: 16, status: 'active' },
  { id: 'burnt-sugar-cheesecake', name: 'Burnt Sugar Cheesecake', category: 'Cake Slice', price: 450, stock: 18, status: 'active' },
  { id: 'chocolate-truffle-cake', name: 'Chocolate Truffle Cake', category: 'Cake Slice', price: 420, stock: 20, status: 'active' },
  { id: 'lemon-poppy-loaf', name: 'Lemon Poppy Loaf', category: 'Tea Cake', price: 280, stock: 24, status: 'active' },
  { id: 'buttermilk-pancakes', name: 'Buttermilk Pancakes', category: 'Pancake Stack', price: 310, stock: 30, status: 'active' },
  { id: 'blueberry-pancakes', name: 'Blueberry Pancakes', category: 'Pancake Stack', price: 360, stock: 26, status: 'active' },
  { id: 'banana-caramel-pancakes', name: 'Banana Caramel Pancakes', category: 'Pancake Stack', price: 340, stock: 26, status: 'active' },
  { id: 'country-sourdough', name: 'Country Sourdough', category: 'Fresh Bread', price: 280, stock: 32, status: 'active' },
  { id: 'rosemary-focaccia', name: 'Rosemary Focaccia', category: 'Fresh Bread', price: 240, stock: 34, status: 'active' },
  { id: 'brioche-loaf', name: 'Brioche Loaf', category: 'Fresh Bread', price: 260, stock: 30, status: 'active' },
  { id: 'salted-caramel-brownie', name: 'Salted Caramel Brownie', category: 'Small Sweet', price: 210, stock: 40, status: 'active' },
  { id: 'brown-butter-cookie', name: 'Brown Butter Cookie', category: 'Cookie', price: 160, stock: 54, status: 'active' },
  { id: 'vanilla-bean-cupcake', name: 'Vanilla Bean Cupcake', category: 'Cupcake', price: 190, stock: 36, status: 'active' },
  { id: 'raspberry-macaron-box', name: 'Raspberry Macaron Box', category: 'Box', price: 520, stock: 14, status: 'active' },
  { id: 'blueberry-muffin', name: 'Blueberry Muffin', category: 'Breakfast', price: 180, stock: 46, status: 'active' },
  { id: 'classic-birthday-cake', name: 'Classic Birthday Cake', category: 'Party Cake', price: 1, stock: 8, status: 'active' }
];

function now() {
  return new Date().toISOString();
}

function slugify(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function createDefaultData() {
  return {
    version: 2,
    items: defaultItems.map(item => ({ ...item })),
    removedItemIds: [],
    customers: [],
    orders: [],
    payments: [],
    paymentIntents: [],
    notifications: [],
    otpRequests: [],
    sessions: [],
    counters: { order: 0 },
    settings: {
      storeName: process.env.STORE_NAME || 'Burnt Sugar Bakery',
      storePhone: process.env.STORE_PHONE || '+91 755 000 0000',
      pickupAddress: '12, Chowk Bazaar Lane, Old City, Bhopal',
      currency: 'INR',
      updatedAt: now()
    }
  };
}

function ensureDataFile() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(DATA_FILE, JSON.stringify(createDefaultData(), null, 2));
  }
}

function readDbFile() {
  ensureDataFile();
  const data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  return normalizeDb(data);
}

function normalizeDb(data = {}) {
  const raw = { ...data };
  delete raw._id;
  const base = createDefaultData();
  const removedItemIds = Array.isArray(raw.removedItemIds) ? raw.removedItemIds : [];
  const byId = new Map((raw.items || []).map(item => [item.id, item]));
  const mergedItems = base.items
    .filter(item => !removedItemIds.includes(item.id))
    .map(item => ({ ...item, ...(byId.get(item.id) || {}) }));
  (raw.items || []).forEach(item => {
    if (item && item.id && !mergedItems.some(existing => existing.id === item.id)) mergedItems.push(item);
  });
  return {
    ...base,
    ...raw,
    items: mergedItems,
    removedItemIds,
    customers: Array.isArray(raw.customers) ? raw.customers : [],
    orders: Array.isArray(raw.orders) ? raw.orders : [],
    payments: Array.isArray(raw.payments) ? raw.payments : [],
    paymentIntents: Array.isArray(raw.paymentIntents) ? raw.paymentIntents : [],
    notifications: Array.isArray(raw.notifications) ? raw.notifications : [],
    otpRequests: Array.isArray(raw.otpRequests) ? raw.otpRequests : [],
    sessions: Array.isArray(raw.sessions) ? raw.sessions : [],
    counters: { ...base.counters, ...(raw.counters || {}) },
    settings: { ...base.settings, ...(raw.settings || {}) }
  };
}

function writeDbFile(data) {
  ensureDataFile();
  const safeData = { ...data, settings: { ...data.settings, updatedAt: now() } };
  fs.writeFileSync(DATA_FILE, JSON.stringify(safeData, null, 2));
  return safeData;
}

async function getMongoCollection() {
  if (!MONGODB_URI) return null;
  if (!mongoClientPromise) {
    const client = new MongoClient(MONGODB_URI, { serverSelectionTimeoutMS: 8000 });
    mongoClientPromise = client.connect();
  }
  const client = await mongoClientPromise;
  return client.db(MONGODB_DB).collection('app_state');
}

async function readDb() {
  const collection = await getMongoCollection();
  if (!collection) return readDbFile();

  const document = await collection.findOne({ _id: APP_STATE_ID });
  if (!document) {
    const data = createDefaultData();
    await collection.updateOne({ _id: APP_STATE_ID }, { $set: { ...data, _id: APP_STATE_ID } }, { upsert: true });
    return data;
  }

  return normalizeDb(document);
}

async function writeDb(data) {
  const normalized = normalizeDb(data);
  const safeData = { ...normalized, settings: { ...normalized.settings, updatedAt: now() } };
  const collection = await getMongoCollection();
  if (!collection) return writeDbFile(safeData);

  await collection.updateOne({ _id: APP_STATE_ID }, { $set: { ...safeData, _id: APP_STATE_ID } }, { upsert: true });
  return safeData;
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(payload);
}

function parseJson(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > 1_000_000) {
        reject(new Error('Request body is too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
  });
}

function createOrderId(data) {
  data.counters.order = Number(data.counters.order || 0) + 1;
  const date = new Date();
  const stamp = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`;
  return `BS-${stamp}-${String(data.counters.order).padStart(4, '0')}`;
}

function calculateEta(order) {
  const baseMinutes = order.fulfillmentType === 'delivery' ? 45 : 25;
  const itemMinutes = Math.min(30, Number(order.itemCount || 0) * 4);
  const etaMinutes = baseMinutes + itemMinutes;
  return {
    minutes: etaMinutes,
    readyAt: new Date(Date.now() + etaMinutes * 60 * 1000).toISOString()
  };
}

function normalizeOrderInput(input, data) {
  const inputItems = Array.isArray(input.items) ? input.items : [];
  if (!inputItems.length) throw new Error('Cart is empty');

  const items = inputItems.map(inputItem => {
    const id = inputItem.id || slugify(inputItem.name);
    const storeItem = data.items.find(item => item.id === id);
    const qty = Math.max(1, Number(inputItem.qty || 1));
    const price = Number(storeItem?.price ?? inputItem.price ?? 0);
    if (!price) throw new Error(`Missing price for ${inputItem.name || id}`);
    return {
      id,
      name: storeItem?.name || inputItem.name,
      price,
      qty,
      total: price * qty
    };
  });

  const itemCount = items.reduce((sum, item) => sum + item.qty, 0);
  const subtotal = items.reduce((sum, item) => sum + item.total, 0);
  const fulfillmentType = input.fulfillmentType === 'delivery' ? 'delivery' : 'pickup';
  const deliveryFee = 0;
  const total = subtotal + deliveryFee;
  return { items, itemCount, subtotal, fulfillmentType, deliveryFee, total };
}

function normalizePhone(value) {
  return String(value || '').replace(/\D/g, '').slice(-10);
}

function upsertCustomer(data, order) {
  const phone = normalizePhone(order.customer?.phone);
  if (!phone) return null;

  const address = String(order.delivery?.address || '').trim();
  const existing = data.customers.find(customer => normalizePhone(customer.phone) === phone);
  const customer = existing || {
    id: `CUST-${phone}`,
    phone,
    name: order.customer.name || 'Guest Customer',
    email: order.customer.email || '',
    addresses: [],
    orderIds: [],
    createdAt: now()
  };

  customer.name = order.customer.name || customer.name;
  customer.email = order.customer.email || customer.email;
  customer.phone = phone;
  customer.orderIds = Array.from(new Set([order.id, ...(customer.orderIds || [])]));
  customer.updatedAt = now();

  if (address && !customer.addresses.some(item => item.address === address)) {
    customer.addresses.unshift({
      type: order.fulfillmentType || 'delivery',
      address,
      notes: order.delivery?.notes || '',
      updatedAt: now()
    });
    customer.addresses = customer.addresses.slice(0, 6);
  }

  if (!existing) data.customers.unshift(customer);
  return customer;
}

function getCustomerOrders(data, phone) {
  const normalizedPhone = normalizePhone(phone);
  if (!normalizedPhone) return { customer: null, orders: [] };

  const customer = data.customers.find(item => normalizePhone(item.phone) === normalizedPhone) || null;
  const orders = data.orders.filter(order => normalizePhone(order.customer?.phone) === normalizedPhone);
  return { customer, orders };
}

function hashOtp(phone, otp) {
  return crypto.createHmac('sha256', OTP_SECRET).update(`${phone}:${otp}`).digest('hex');
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function isFuture(value) {
  return Boolean(value && new Date(value).getTime() > Date.now());
}

function getExpiry(minutes) {
  return new Date(Date.now() + minutes * 60 * 1000).toISOString();
}

function getSessionExpiry() {
  return new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

function upsertCustomerProfile(data, profile) {
  const phone = normalizePhone(profile.phone);
  if (!phone) throw new Error('Enter a valid 10 digit mobile number');

  const existing = data.customers.find(customer => normalizePhone(customer.phone) === phone);
  const customer = existing || {
    id: `CUST-${phone}`,
    phone,
    name: 'Guest Customer',
    email: '',
    addresses: [],
    orderIds: [],
    createdAt: now()
  };

  if (profile.name) customer.name = String(profile.name).trim();
  if (profile.email) customer.email = String(profile.email).trim();
  customer.phone = phone;
  customer.updatedAt = now();

  if (!existing) data.customers.unshift(customer);
  return customer;
}

function sendTwilioSms(toPhone, message) {
  const accountSid = process.env.TWILIO_ACCOUNT_SID || '';
  const authToken = process.env.TWILIO_AUTH_TOKEN || '';
  const fromPhone = process.env.TWILIO_FROM_PHONE || process.env.TWILIO_PHONE_NUMBER || process.env.TWILIO_FROM_NUMBER || '';
  if (!accountSid || !authToken || !fromPhone) {
    const missing = [
      !accountSid && 'TWILIO_ACCOUNT_SID',
      !authToken && 'TWILIO_AUTH_TOKEN',
      !fromPhone && 'TWILIO_FROM_PHONE'
    ].filter(Boolean).join(', ');
    return Promise.reject(new Error(`SMS login is not configured on this server. Add missing Render environment variables: ${missing}.`));
  }

  const payload = new URLSearchParams({
    To: `+91${normalizePhone(toPhone)}`,
    From: fromPhone,
    Body: message
  }).toString();

  const auth = Buffer.from(`${accountSid}:${authToken}`).toString('base64');
  const options = {
    hostname: 'api.twilio.com',
    path: `/2010-04-01/Accounts/${accountSid}/Messages.json`,
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': Buffer.byteLength(payload)
    },
    timeout: 15000
  };

  return new Promise((resolve, reject) => {
    const request = https.request(options, response => {
      let data = '';
      response.on('data', chunk => { data += chunk; });
      response.on('end', () => {
        let parsed = {};
        try { parsed = data ? JSON.parse(data) : {}; } catch { parsed = { raw: data }; }
        if (response.statusCode >= 200 && response.statusCode < 300) return resolve(parsed);
        reject(new Error(parsed.message || `SMS provider failed with ${response.statusCode}`));
      });
    });
    request.on('error', reject);
    request.on('timeout', () => request.destroy(new Error('SMS request timed out')));
    request.write(payload);
    request.end();
  });
}

async function requestOtp(input) {
  const phone = normalizePhone(input.phone);
  if (phone.length !== 10) throw new Error('Enter a valid 10 digit mobile number');

  const data = await readDb();
  const recent = data.otpRequests.find(item => item.phone === phone && !item.usedAt && Date.now() - new Date(item.createdAt).getTime() < 45000);
  if (recent) throw new Error('Please wait a few seconds before requesting another OTP');

  const otp = String(crypto.randomInt(100000, 1000000));
  const expiresAt = getExpiry(OTP_TTL_MINUTES);
  await sendTwilioSms(phone, `Your Burnt Sugar login OTP is ${otp}. It expires in ${OTP_TTL_MINUTES} minutes.`);

  data.otpRequests.unshift({
    id: `OTP-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
    phone,
    hash: hashOtp(phone, otp),
    attempts: 0,
    expiresAt,
    createdAt: now()
  });
  data.otpRequests = data.otpRequests.filter(item => !item.usedAt && isFuture(item.expiresAt)).slice(0, 80);
  upsertCustomerProfile(data, input);
  await writeDb(data);
  return { ok: true, phone, expiresAt };
}

async function verifyOtp(input) {
  const phone = normalizePhone(input.phone);
  const otp = String(input.otp || '').replace(/\D/g, '');
  if (phone.length !== 10) throw new Error('Enter a valid 10 digit mobile number');
  if (otp.length !== 6) throw new Error('Enter the 6 digit OTP');

  const data = await readDb();
  const request = data.otpRequests.find(item => item.phone === phone && !item.usedAt && isFuture(item.expiresAt));
  if (!request) throw new Error('OTP expired. Please request a new OTP.');

  request.attempts = Number(request.attempts || 0) + 1;
  if (request.attempts > 5) {
    request.usedAt = now();
    await writeDb(data);
    throw new Error('Too many OTP attempts. Please request a new OTP.');
  }

  const expected = Buffer.from(request.hash || '');
  const actual = Buffer.from(hashOtp(phone, otp));
  const ok = expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  if (!ok) {
    await writeDb(data);
    throw new Error('Invalid OTP. Please try again.');
  }

  request.usedAt = now();
  const customer = upsertCustomerProfile(data, input);
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = getSessionExpiry();
  data.sessions.unshift({
    id: `SES-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
    customerId: customer.id,
    phone,
    tokenHash: hashToken(token),
    expiresAt,
    createdAt: now()
  });
  data.sessions = data.sessions.filter(session => isFuture(session.expiresAt)).slice(0, 200);
  await writeDb(data);

  return { token, expiresAt, customer };
}

async function getSessionCustomer(req) {
  const auth = String(req.headers.authorization || '');
  const match = auth.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;

  const data = await readDb();
  const tokenHash = hashToken(match[1]);
  const session = data.sessions.find(item => item.tokenHash === tokenHash && isFuture(item.expiresAt));
  if (!session) return null;

  const customer = data.customers.find(item => item.id === session.customerId || normalizePhone(item.phone) === session.phone) || null;
  if (!customer) return null;
  const { orders } = getCustomerOrders(data, customer.phone);
  return { customer, orders, session };
}

async function logoutCustomer(req) {
  const auth = String(req.headers.authorization || '');
  const match = auth.match(/^Bearer\s+(.+)$/i);
  if (!match) return { ok: true };

  const data = await readDb();
  const tokenHash = hashToken(match[1]);
  const before = data.sessions.length;
  data.sessions = data.sessions.filter(session => session.tokenHash !== tokenHash);
  if (data.sessions.length !== before) await writeDb(data);
  return { ok: true };
}

function reserveStock(data, items) {
  items.forEach(orderItem => {
    const item = data.items.find(storeItem => storeItem.id === orderItem.id);
    if (item) item.stock = Math.max(0, Number(item.stock || 0) - orderItem.qty);
  });
}

function addNotification(data, type, message, order) {
  data.notifications = Array.isArray(data.notifications) ? data.notifications : [];
  const notification = {
    id: `N-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    type,
    message,
    orderId: order?.id || '',
    paymentStatus: order?.payment?.status || '',
    createdAt: now(),
    read: false
  };
  data.notifications.unshift(notification);
  data.notifications = data.notifications.slice(0, 100);
  return notification;
}

function sendOrderEvent(res, payload) {
  res.write(`event: order\n`);
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function broadcastOrderUpdate(order) {
  if (!order?.id) return;
  const clients = orderEventClients.get(order.id);
  if (!clients?.size) return;
  const payload = { order, progress: getOrderProgress(order) };
  clients.forEach(res => {
    try {
      sendOrderEvent(res, payload);
    } catch {
      clients.delete(res);
    }
  });
}

function buildOrder(data, input, paymentMode, paymentStatus) {
  const totals = normalizeOrderInput(input, data);
  const id = createOrderId(data);
  const eta = calculateEta(totals);
  return {
    id,
    status: paymentMode === 'Online' ? 'Payment Pending' : 'New',
    fulfillmentType: totals.fulfillmentType,
    customer: {
      name: String(input.customerName || 'Guest Customer').trim(),
      phone: String(input.customerPhone || '').trim(),
      email: String(input.customerEmail || '').trim()
    },
    delivery: {
      address: String(input.deliveryAddress || '').trim(),
      notes: String(input.deliveryNotes || '').trim(),
      preferredTime: String(input.preferredTime || '').trim(),
      etaMinutes: eta.minutes,
      etaAt: eta.readyAt
    },
    items: totals.items,
    itemCount: totals.itemCount,
    subtotal: totals.subtotal,
    deliveryFee: totals.deliveryFee,
    total: totals.total,
    payment: {
      id: '',
      orderId: id,
      providerOrderId: '',
      providerPaymentId: '',
      method: paymentMode,
      status: paymentStatus,
      amount: totals.total,
      createdAt: now()
    },
    source: input.source || 'Customer App',
    createdAt: now(),
    updatedAt: now()
  };
}

function razorpayRequest(method, apiPath, body) {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) {
    return Promise.reject(new Error('Payments are not configured. Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in Render environment variables.'));
  }

  const payload = body ? JSON.stringify(body) : '';
  const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
  const options = {
    hostname: 'api.razorpay.com',
    path: apiPath,
    method,
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(payload)
    },
    timeout: 15000
  };

  return new Promise((resolve, reject) => {
    const request = https.request(options, response => {
      let data = '';
      response.on('data', chunk => { data += chunk; });
      response.on('end', () => {
        let parsed = {};
        try { parsed = data ? JSON.parse(data) : {}; } catch { parsed = { raw: data }; }
        if (response.statusCode >= 200 && response.statusCode < 300) return resolve(parsed);
        reject(new Error(parsed.error?.description || parsed.error?.reason || `Razorpay API failed with ${response.statusCode}`));
      });
    });
    request.on('error', reject);
    request.on('timeout', () => request.destroy(new Error('Razorpay request timed out')));
    if (payload) request.write(payload);
    request.end();
  });
}

function verifyRazorpaySignature(providerOrderId, paymentId, signature) {
  const secret = process.env.RAZORPAY_KEY_SECRET;
  if (!secret) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${providerOrderId}|${paymentId}`).digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature || ''));
  } catch {
    return false;
  }
}

async function createOnlinePayment(input) {
  const data = await readDb();
  const paymentMode = input.paymentMethod === 'UPI' ? 'UPI' : 'Online';
  const order = buildOrder(data, input, paymentMode, 'Pending');
  order.status = 'Payment Pending';
  order.payment.id = `PAY-${order.id}`;

  const providerOrder = await razorpayRequest('POST', '/v1/orders', {
    amount: Math.round(order.total * 100),
    currency: 'INR',
    receipt: order.id,
    notes: {
      app_order_id: order.id,
      customer_name: order.customer.name,
      fulfillment: order.fulfillmentType
    }
  });

  order.payment.providerOrderId = providerOrder.id;
  data.paymentIntents = Array.isArray(data.paymentIntents) ? data.paymentIntents : [];
  data.paymentIntents.unshift({
    id: order.id,
    order,
    providerOrderId: providerOrder.id,
    amount: order.total,
    status: 'Pending',
    createdAt: now()
  });
  data.paymentIntents = data.paymentIntents.slice(0, 100);
  await writeDb(data);

  return {
    order,
    razorpay: {
      keyId: process.env.RAZORPAY_KEY_ID,
      orderId: providerOrder.id,
      amount: providerOrder.amount,
      currency: providerOrder.currency,
      name: data.settings.storeName
    }
  };
}

async function createCashOrder(input) {
  const data = await readDb();
  const order = buildOrder(data, input, 'Cash on Delivery', 'Pending');
  order.status = 'New';
  order.payment.id = `PAY-${order.id}`;
  order.payment.cod = true;
  data.orders.unshift(order);
  data.payments.unshift(order.payment);
  reserveStock(data, order.items);
  upsertCustomer(data, order);
  addNotification(data, 'order.cod', `COD order ${order.id} placed for ${order.customer.name || 'Guest Customer'}.`, order);
  await writeDb(data);
  broadcastOrderUpdate(order);
  return order;
}

async function createFamPayIntent(input) {
  const data = await readDb();
  const utr = String(input.paymentReference || input.utr || '').trim();
  if (!utr) throw new Error('Enter the FamPay UTR or payment reference after paying.');
  const order = buildOrder(data, input, 'FamPay', 'Submitted');
  order.status = 'Payment Review';
  order.payment.id = `PAY-${order.id}`;
  order.payment.upiId = DIRECT_UPI_ID;
  order.payment.providerPaymentId = utr;
  order.payment.submittedAt = now();

  data.paymentIntents = Array.isArray(data.paymentIntents) ? data.paymentIntents : [];
  data.paymentIntents.unshift({
    id: order.id,
    order,
    provider: 'FamPay',
    upiId: DIRECT_UPI_ID,
    amount: order.total,
    utr,
    status: 'Submitted',
    createdAt: now()
  });
  data.paymentIntents = data.paymentIntents.slice(0, 100);
  addNotification(data, 'payment.review', `FamPay payment submitted for ${order.id}. Check UTR ${utr}.`, order);
  await writeDb(data);
  return { id: order.id, amount: order.total, upiId: DIRECT_UPI_ID, status: 'Submitted' };
}

async function confirmFamPayIntent(intentId) {
  const data = await readDb();
  data.paymentIntents = Array.isArray(data.paymentIntents) ? data.paymentIntents : [];
  const intent = data.paymentIntents.find(item => item.id === intentId);
  if (!intent) throw new Error('FamPay payment submission not found');
  const order = intent.order;
  order.status = 'Confirmed';
  order.payment.status = 'Paid';
  order.payment.providerPaymentId = intent.utr || order.payment.providerPaymentId || '';
  order.payment.paidAt = now();
  order.updatedAt = now();
  reserveStock(data, order.items);
  data.orders.unshift(order);
  data.payments.unshift(order.payment);
  data.paymentIntents = data.paymentIntents.filter(item => item.id !== intentId);
  upsertCustomer(data, order);
  addNotification(data, 'payment.confirmed', `FamPay payment confirmed for order ${order.id}.`, order);
  await writeDb(data);
  broadcastOrderUpdate(order);
  return order;
}

async function rejectFamPayIntent(intentId) {
  const data = await readDb();
  data.paymentIntents = Array.isArray(data.paymentIntents) ? data.paymentIntents : [];
  const intent = data.paymentIntents.find(item => item.id === intentId);
  if (!intent) throw new Error('FamPay payment submission not found');
  intent.status = 'Rejected';
  intent.rejectedAt = now();
  addNotification(data, 'payment.rejected', `FamPay submission ${intentId} was rejected.`, intent.order);
  await writeDb(data);
  return intent;
}

async function createDirectUpiOrder(input) {
  throw new Error('Direct UPI orders are disabled because payment cannot be verified automatically. Use verified online payment or Cash on Delivery.');
}

async function verifyOnlinePayment(input) {
  const data = await readDb();
  data.paymentIntents = Array.isArray(data.paymentIntents) ? data.paymentIntents : [];
  const existingOrder = data.orders.find(item => item.id === input.appOrderId);
  const intent = data.paymentIntents.find(item => item.id === input.appOrderId);
  const order = existingOrder || intent?.order;
  if (!order) throw new Error('Pending order not found');
  if (order.status === 'Confirmed') return order;

  const ok = verifyRazorpaySignature(input.razorpay_order_id, input.razorpay_payment_id, input.razorpay_signature);
  if (!ok || input.razorpay_order_id !== order.payment.providerOrderId) {
    if (existingOrder) {
      order.payment.status = 'Failed';
      order.status = 'Payment Failed';
      order.payment.providerPaymentId = input.razorpay_payment_id || '';
      order.updatedAt = now();
      const failedPayment = data.payments.find(item => item.orderId === order.id);
      if (failedPayment) Object.assign(failedPayment, order.payment);
    }
    if (intent) {
      intent.status = 'Failed';
      intent.failedAt = now();
    }
    await writeDb(data);
    throw new Error('Payment verification failed');
  }

  order.status = 'Confirmed';
  order.payment.status = 'Paid';
  order.payment.providerOrderId = input.razorpay_order_id;
  order.payment.providerPaymentId = input.razorpay_payment_id;
  order.payment.signature = input.razorpay_signature;
  order.payment.paidAt = now();
  order.updatedAt = now();
  reserveStock(data, order.items);
  if (!existingOrder) {
    data.orders.unshift(order);
    data.payments.unshift(order.payment);
  }
  data.paymentIntents = data.paymentIntents.filter(item => item.id !== order.id);
  const payment = data.payments.find(item => item.orderId === order.id);
  if (payment) Object.assign(payment, order.payment);
  upsertCustomer(data, order);
  addNotification(data, 'payment.confirmed', `Payment confirmed for order ${order.id}.`, order);
  await writeDb(data);
  broadcastOrderUpdate(order);
  return order;
}

function getOrderProgress(order) {
  const deliverySteps = ['Confirmed', 'Preparing', 'Ready', 'Out For Delivery', 'Completed'];
  const pickupSteps = ['Confirmed', 'Preparing', 'Ready', 'Completed'];
  let activeSteps = order.fulfillmentType === 'delivery' ? deliverySteps : pickupSteps;
  if (['New', 'Payment Pending', 'Payment Failed'].includes(order.status)) {
    activeSteps = [order.status, ...activeSteps];
  }
  const current = activeSteps.indexOf(order.status);
  return {
    steps: activeSteps,
    currentStep: current === -1 ? 0 : current,
    etaMinutes: order.delivery?.etaMinutes || 30,
    etaAt: order.delivery?.etaAt || null
  };
}

async function streamOrderEvents(req, res, orderId) {
  const data = await readDb();
  const order = data.orders.find(item => item.id === orderId);
  if (!order) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Order not found');
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive'
  });
  res.write(': connected\n\n');

  if (!orderEventClients.has(orderId)) orderEventClients.set(orderId, new Set());
  const clients = orderEventClients.get(orderId);
  clients.add(res);
  sendOrderEvent(res, { order, progress: getOrderProgress(order) });

  const heartbeat = setInterval(() => {
    try {
      res.write(': heartbeat\n\n');
    } catch {
      clearInterval(heartbeat);
      clients.delete(res);
    }
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    clients.delete(res);
    if (!clients.size) orderEventClients.delete(orderId);
  });
}

function getMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.svg': 'image/svg+xml'
  }[ext] || 'application/octet-stream';
}

function serveStatic(req, res, url) {
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/') pathname = '/burnt-sugar-bakery.html';
  const filePath = path.normalize(path.join(PUBLIC_DIR, pathname));
  if (!filePath.startsWith(PUBLIC_DIR) || filePath.includes(`${path.sep}data${path.sep}`)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  fs.readFile(filePath, (error, data) => {
    if (error) {
      res.writeHead(404);
      return res.end('Not found');
    }
    res.writeHead(200, {
      'Content-Type': getMimeType(filePath),
      'Cache-Control': 'no-store'
    });
    res.end(data);
  });
}

async function handleApi(req, res, url) {
  try {
    if (req.method === 'GET' && url.pathname === '/api/health') {
      return sendJson(res, 200, {
        ok: true,
        time: now(),
        paymentsConfigured: Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET),
        authConfigured: Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && (process.env.TWILIO_FROM_PHONE || process.env.TWILIO_PHONE_NUMBER || process.env.TWILIO_FROM_NUMBER)),
        database: MONGODB_URI ? 'mongodb' : 'json'
      });
    }

    if (req.method === 'GET' && url.pathname === '/api/config') {
      return sendJson(res, 200, {
        razorpayKeyId: process.env.RAZORPAY_KEY_ID || '',
        directUpiId: DIRECT_UPI_ID,
        storeName: process.env.STORE_NAME || 'Burnt Sugar Bakery',
        authConfigured: Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && (process.env.TWILIO_FROM_PHONE || process.env.TWILIO_PHONE_NUMBER || process.env.TWILIO_FROM_NUMBER)),
        database: MONGODB_URI ? 'mongodb' : 'json'
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/auth/request-otp') {
      const result = await requestOtp(await parseJson(req));
      return sendJson(res, 200, result);
    }

    if (req.method === 'POST' && url.pathname === '/api/auth/verify-otp') {
      const result = await verifyOtp(await parseJson(req));
      return sendJson(res, 200, result);
    }

    if (req.method === 'GET' && url.pathname === '/api/auth/me') {
      const session = await getSessionCustomer(req);
      if (!session) return sendJson(res, 401, { error: 'Login required' });
      return sendJson(res, 200, {
        customer: session.customer,
        orders: session.orders,
        progressByOrderId: Object.fromEntries(session.orders.map(order => [order.id, getOrderProgress(order)]))
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/auth/logout') {
      const result = await logoutCustomer(req);
      return sendJson(res, 200, result);
    }

    if (req.method === 'GET' && url.pathname === '/api/admin/data') {
      return sendJson(res, 200, await readDb());
    }

    if (req.method === 'POST' && url.pathname === '/api/admin/reset') {
      const data = createDefaultData();
      await writeDb(data);
      return sendJson(res, 200, data);
    }

    if (req.method === 'GET' && url.pathname === '/api/items') {
      const data = await readDb();
      return sendJson(res, 200, data.items.filter(item => item.status !== 'hidden'));
    }

    if (req.method === 'POST' && url.pathname === '/api/orders/cash') {
      const order = await createCashOrder(await parseJson(req));
      return sendJson(res, 201, { order, progress: getOrderProgress(order) });
    }

    if (req.method === 'POST' && url.pathname === '/api/payments/fampay-intents') {
      const intent = await createFamPayIntent(await parseJson(req));
      return sendJson(res, 201, { intent });
    }

    if (req.method === 'POST' && url.pathname === '/api/orders/direct-upi') {
      const order = await createDirectUpiOrder(await parseJson(req));
      return sendJson(res, 201, { order, progress: getOrderProgress(order), upiId: DIRECT_UPI_ID });
    }

    if (req.method === 'POST' && url.pathname === '/api/orders/create-payment') {
      const result = await createOnlinePayment(await parseJson(req));
      return sendJson(res, 201, result);
    }

    if (req.method === 'POST' && url.pathname === '/api/orders/verify-payment') {
      const order = await verifyOnlinePayment(await parseJson(req));
      return sendJson(res, 200, { order, progress: getOrderProgress(order) });
    }

    const orderEventsMatch = url.pathname.match(/^\/api\/orders\/([^/]+)\/events$/);
    if (req.method === 'GET' && orderEventsMatch) {
      return streamOrderEvents(req, res, orderEventsMatch[1]);
    }

    const customerOrdersMatch = url.pathname.match(/^\/api\/customers\/([^/]+)\/orders$/);
    if (req.method === 'GET' && customerOrdersMatch) {
      const data = await readDb();
      const { customer, orders } = getCustomerOrders(data, customerOrdersMatch[1]);
      return sendJson(res, 200, {
        customer,
        orders,
        progressByOrderId: Object.fromEntries(orders.map(order => [order.id, getOrderProgress(order)]))
      });
    }

    const orderMatch = url.pathname.match(/^\/api\/orders\/([^/]+)$/);
    if (req.method === 'GET' && orderMatch) {
      const data = await readDb();
      const order = data.orders.find(item => item.id === orderMatch[1]);
      if (!order) return sendJson(res, 404, { error: 'Order not found' });
      return sendJson(res, 200, { order, progress: getOrderProgress(order) });
    }

    const statusMatch = url.pathname.match(/^\/api\/admin\/orders\/([^/]+)\/status$/);
    if (req.method === 'PATCH' && statusMatch) {
      const body = await parseJson(req);
      const data = await readDb();
      const order = data.orders.find(item => item.id === statusMatch[1]);
      if (!order) return sendJson(res, 404, { error: 'Order not found' });
      order.status = body.status || order.status;
      if (body.etaMinutes) {
        order.delivery.etaMinutes = Number(body.etaMinutes);
        order.delivery.etaAt = new Date(Date.now() + Number(body.etaMinutes) * 60 * 1000).toISOString();
      }
      order.updatedAt = now();
      await writeDb(data);
      broadcastOrderUpdate(order);
      return sendJson(res, 200, { order });
    }

    const paymentMatch = url.pathname.match(/^\/api\/admin\/orders\/([^/]+)\/payment$/);
    if (req.method === 'PATCH' && paymentMatch) {
      const body = await parseJson(req);
      const data = await readDb();
      const order = data.orders.find(item => item.id === paymentMatch[1]);
      if (!order) return sendJson(res, 404, { error: 'Order not found' });
      const previousStatus = order.payment.status;
      order.payment.status = body.status || order.payment.status;
      if (order.payment.status === 'Paid') {
        order.payment.paidAt = order.payment.paidAt || now();
        if (['Payment Pending', 'Payment Failed'].includes(order.status)) order.status = 'Confirmed';
        if (previousStatus !== 'Paid') addNotification(data, 'payment.confirmed', `Payment confirmed for order ${order.id}.`, order);
      }
      const payment = data.payments.find(item => item.orderId === order.id);
      if (payment) Object.assign(payment, order.payment);
      order.updatedAt = now();
      await writeDb(data);
      broadcastOrderUpdate(order);
      return sendJson(res, 200, { order });
    }

    const famPayConfirmMatch = url.pathname.match(/^\/api\/admin\/fampay-intents\/([^/]+)\/confirm$/);
    if (req.method === 'POST' && famPayConfirmMatch) {
      const order = await confirmFamPayIntent(famPayConfirmMatch[1]);
      return sendJson(res, 200, { order, progress: getOrderProgress(order) });
    }

    const famPayRejectMatch = url.pathname.match(/^\/api\/admin\/fampay-intents\/([^/]+)\/reject$/);
    if (req.method === 'POST' && famPayRejectMatch) {
      const intent = await rejectFamPayIntent(famPayRejectMatch[1]);
      return sendJson(res, 200, { intent });
    }

    if (req.method === 'POST' && url.pathname === '/api/admin/items') {
      const body = await parseJson(req);
      const data = await readDb();
      const item = {
        id: body.id || slugify(body.name),
        name: body.name || 'Untitled Item',
        category: body.category || 'Bakery',
        price: Number(body.price || 0),
        stock: Number(body.stock || 0),
        status: body.status || 'active',
        updatedAt: now()
      };
      const existing = data.items.find(current => current.id === item.id);
      if (existing) Object.assign(existing, item);
      else data.items.unshift({ ...item, createdAt: now() });
      data.removedItemIds = (data.removedItemIds || []).filter(itemId => itemId !== item.id);
      await writeDb(data);
      return sendJson(res, 200, { item });
    }

    const itemMatch = url.pathname.match(/^\/api\/admin\/items\/([^/]+)$/);
    if (itemMatch && req.method === 'DELETE') {
      const data = await readDb();
      data.items = data.items.filter(item => item.id !== itemMatch[1]);
      data.removedItemIds = Array.from(new Set([...(data.removedItemIds || []), itemMatch[1]]));
      await writeDb(data);
      return sendJson(res, 200, { ok: true });
    }

    return sendJson(res, 404, { error: 'API route not found' });
  } catch (error) {
    return sendJson(res, 400, { error: error.message || 'Request failed' });
  }
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname.startsWith('/api/')) return handleApi(req, res, url);
  return serveStatic(req, res, url);
});

server.listen(PORT, () => {
  console.log(`Burnt Sugar app running on http://localhost:${PORT}`);
});
