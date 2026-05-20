(function () {
  const STORAGE_KEY = 'burntSugarAdminData';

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
    { id: 'classic-birthday-cake', name: 'Classic Birthday Cake', category: 'Party Cake', price: 1250, stock: 8, status: 'active' }
  ];

  function now() {
    return new Date().toISOString();
  }

  function slugify(value) {
    return String(value || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function createDefaultData() {
    return {
      version: 1,
      items: clone(defaultItems),
      removedItemIds: [],
      orders: [],
      payments: [],
      settings: {
        currency: 'INR',
        storeName: 'Burnt Sugar Bakery',
        pickupAddress: '12, Chowk Bazaar Lane, Old City, Bhopal',
        createdAt: now(),
        updatedAt: now()
      }
    };
  }

  function normalizeData(data) {
    const base = createDefaultData();
    const current = data && typeof data === 'object' ? data : {};
    const existingItems = Array.isArray(current.items) ? current.items : [];
    const removedItemIds = Array.isArray(current.removedItemIds) ? current.removedItemIds : [];
    const byId = new Map(existingItems.map(item => [item.id, item]));
    const mergedItems = base.items
      .filter(item => !removedItemIds.includes(item.id))
      .map(item => ({ ...item, ...(byId.get(item.id) || {}) }));

    existingItems.forEach(item => {
      if (item && item.id && !mergedItems.some(existing => existing.id === item.id)) {
        mergedItems.push(item);
      }
    });

    return {
      ...base,
      ...current,
      items: mergedItems,
      removedItemIds,
      orders: Array.isArray(current.orders) ? current.orders : [],
      payments: Array.isArray(current.payments) ? current.payments : [],
      settings: { ...base.settings, ...(current.settings || {}), updatedAt: now() }
    };
  }

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const data = normalizeData(raw ? JSON.parse(raw) : null);
      save(data);
      return data;
    } catch (error) {
      const data = createDefaultData();
      save(data);
      return data;
    }
  }

  function save(data) {
    const normalized = normalizeData(data);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
    return normalized;
  }

  function createOrderId(data) {
    const date = new Date();
    const stamp = [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, '0'),
      String(date.getDate()).padStart(2, '0')
    ].join('');
    const sequence = String((data.orders || []).length + 1).padStart(4, '0');
    return `BS-${stamp}-${sequence}`;
  }

  function addOrder(input) {
    const data = load();
    const orderItems = (input.items || []).map(item => {
      const qty = Number(item.qty) || 1;
      const price = Number(item.price) || 0;
      return {
        id: item.id || slugify(item.name),
        name: item.name,
        price,
        qty,
        total: price * qty
      };
    });
    const subtotal = orderItems.reduce((sum, item) => sum + item.total, 0);
    const deliveryFee = input.fulfillmentType === 'delivery' ? Number(input.deliveryFee || 60) : 0;
    const total = subtotal + deliveryFee;
    const orderId = createOrderId(data);
    const payment = {
      id: `PAY-${orderId}`,
      orderId,
      method: input.paymentMethod || 'cash',
      status: input.paymentStatus || 'Pending',
      amount: total,
      reference: input.paymentReference || '',
      createdAt: now()
    };
    const order = {
      id: orderId,
      status: input.status || 'New',
      fulfillmentType: input.fulfillmentType || 'pickup',
      customer: {
        name: input.customerName || 'Guest Customer',
        phone: input.customerPhone || '',
        email: input.customerEmail || ''
      },
      delivery: {
        address: input.deliveryAddress || '',
        notes: input.deliveryNotes || '',
        preferredTime: input.preferredTime || ''
      },
      items: orderItems,
      itemCount: orderItems.reduce((sum, item) => sum + item.qty, 0),
      subtotal,
      deliveryFee,
      total,
      payment,
      source: input.source || 'Customer App',
      createdAt: now(),
      updatedAt: now()
    };

    orderItems.forEach(orderItem => {
      const item = data.items.find(storeItem => storeItem.id === orderItem.id);
      if (item) {
        item.stock = Math.max(0, Number(item.stock || 0) - orderItem.qty);
      }
    });

    data.orders.unshift(order);
    data.payments.unshift(payment);
    data.settings.updatedAt = now();
    save(data);
    return order;
  }

  function updateOrderStatus(orderId, status) {
    const data = load();
    const order = data.orders.find(item => item.id === orderId);
    if (order) {
      order.status = status;
      order.updatedAt = now();
    }
    save(data);
    return order;
  }

  function updatePaymentStatus(orderId, status) {
    const data = load();
    const order = data.orders.find(item => item.id === orderId);
    const payment = data.payments.find(item => item.orderId === orderId);
    if (order) {
      order.payment.status = status;
      order.updatedAt = now();
    }
    if (payment) payment.status = status;
    save(data);
    return payment;
  }

  function upsertItem(itemInput) {
    const data = load();
    const id = itemInput.id || slugify(itemInput.name);
    const existing = data.items.find(item => item.id === id);
    const item = {
      id,
      name: itemInput.name || 'Untitled Item',
      category: itemInput.category || 'Bakery',
      price: Number(itemInput.price) || 0,
      stock: Number(itemInput.stock) || 0,
      status: itemInput.status || 'active',
      updatedAt: now()
    };

    if (existing) {
      Object.assign(existing, item);
    } else {
      data.items.unshift({ ...item, createdAt: now() });
    }
    data.removedItemIds = (data.removedItemIds || []).filter(itemId => itemId !== id);
    data.settings.updatedAt = now();
    save(data);
    return item;
  }

  function removeItem(itemId) {
    const data = load();
    data.items = data.items.filter(item => item.id !== itemId);
    data.removedItemIds = Array.from(new Set([...(data.removedItemIds || []), itemId]));
    data.settings.updatedAt = now();
    save(data);
  }

  function resetDemoData() {
    const data = createDefaultData();
    save(data);
    return data;
  }

  window.BurntSugarStore = {
    STORAGE_KEY,
    slugify,
    load,
    save,
    addOrder,
    updateOrderStatus,
    updatePaymentStatus,
    upsertItem,
    removeItem,
    resetDemoData
  };
})();
