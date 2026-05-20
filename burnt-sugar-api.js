(function () {
  function getAuthToken() {
    try {
      return localStorage.getItem('burntSugarAuthToken') || '';
    } catch {
      return '';
    }
  }

  async function request(path, options = {}) {
    const token = getAuthToken();
    const response = await fetch(path, {
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(options.headers || {})
      },
      ...options
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.error || 'Request failed');
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function loadRazorpayCheckout() {
    return new Promise((resolve, reject) => {
      if (window.Razorpay) return resolve();
      const script = document.createElement('script');
      script.src = 'https://checkout.razorpay.com/v1/checkout.js';
      script.onload = resolve;
      script.onerror = () => reject(new Error('Could not load Razorpay Checkout'));
      document.head.appendChild(script);
    });
  }

  function openRazorpay(options) {
    return new Promise((resolve, reject) => {
      const checkout = new window.Razorpay({
        ...options,
        handler: resolve,
        modal: {
          ondismiss: () => reject(new Error('Payment popup closed before payment was completed'))
        },
        retry: {
          enabled: true,
          max_count: 2
        }
      });
      checkout.open();
    });
  }

  async function payAndCreateOrder(orderPayload, options = {}) {
    const created = await request('/api/orders/create-payment', {
      method: 'POST',
      body: JSON.stringify(orderPayload)
    });

    await loadRazorpayCheckout();
    const upiOnly = orderPayload.paymentMethod === 'UPI';
    const response = await openRazorpay({
      key: created.razorpay.keyId,
      amount: created.razorpay.amount,
      currency: created.razorpay.currency,
      name: created.razorpay.name,
      description: upiOnly ? 'UPI payment' : `Payment ${created.order.id}`,
      order_id: created.razorpay.orderId,
      prefill: {
        name: orderPayload.customerName || '',
        email: orderPayload.customerEmail || '',
        contact: orderPayload.customerPhone || ''
      },
      notes: {
        app_order_id: created.order.id
      },
      ...(upiOnly ? {
        method: {
          upi: true,
          card: false,
          netbanking: false,
          wallet: false,
          paylater: false,
          emi: false
        },
        config: {
          display: {
            blocks: {
              upi: {
                name: 'Pay using UPI',
                instruments: [
                  { method: 'upi' }
                ]
              }
            },
            sequence: ['block.upi'],
            preferences: {
              show_default_blocks: false
            }
          }
        }
      } : {}),
      theme: {
        color: '#B8762C'
      }
    }).catch(error => {
      error.pendingOrder = created.order;
      throw error;
    });

    return request('/api/orders/verify-payment', {
      method: 'POST',
      body: JSON.stringify({
        appOrderId: created.order.id,
        razorpay_order_id: response.razorpay_order_id,
        razorpay_payment_id: response.razorpay_payment_id,
        razorpay_signature: response.razorpay_signature
      })
    }).catch(error => {
      error.pendingOrder = created.order;
      throw error;
    });
  }

  window.BurntSugarApi = {
    request,
    listItems: () => request('/api/items'),
    requestOtp: payload => request('/api/auth/request-otp', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
    verifyOtp: payload => request('/api/auth/verify-otp', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
    getMe: () => request('/api/auth/me'),
    logout: () => request('/api/auth/logout', { method: 'POST' }),
    getAdminData: () => request('/api/admin/data'),
    getOrder: orderId => request(`/api/orders/${encodeURIComponent(orderId)}`),
    getCustomerOrders: phone => request(`/api/customers/${encodeURIComponent(phone)}/orders`),
    createCashOrder: payload => request('/api/orders/cash', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
    createFamPayIntent: payload => request('/api/payments/fampay-intents', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
    createDirectUpiOrder: payload => request('/api/orders/direct-upi', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
    payAndCreateOrder,
    updateOrderStatus: (orderId, status, etaMinutes) => request(`/api/admin/orders/${encodeURIComponent(orderId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status, etaMinutes })
    }),
    updatePaymentStatus: (orderId, status) => request(`/api/admin/orders/${encodeURIComponent(orderId)}/payment`, {
      method: 'PATCH',
      body: JSON.stringify({ status })
    }),
    confirmFamPayIntent: intentId => request(`/api/admin/fampay-intents/${encodeURIComponent(intentId)}/confirm`, {
      method: 'POST'
    }),
    rejectFamPayIntent: intentId => request(`/api/admin/fampay-intents/${encodeURIComponent(intentId)}/reject`, {
      method: 'POST'
    }),
    saveItem: item => request('/api/admin/items', {
      method: 'POST',
      body: JSON.stringify(item)
    }),
    removeItem: itemId => request(`/api/admin/items/${encodeURIComponent(itemId)}`, {
      method: 'DELETE'
    }),
    resetData: () => request('/api/admin/reset', { method: 'POST' })
  };
})();
