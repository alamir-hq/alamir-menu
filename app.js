(() => {
  const CFG = window.ALAMIR_CONFIG || {};
  const CART_KEY = 'alamir_cart_v1';
  const LOCAL_MENU_KEY = 'alamir_local_menu_v1';
  const LOCAL_ORDERS_KEY = 'alamir_local_orders_v1';
  const THEME_KEY = 'alamir_theme_v1';

  let state = {
    store: {},
    categories: [],
    items: [],
    activeCategory: 'all',
    activeBrand: 'all',
    search: '',
    selectedVariants: {},
    cart: loadCart(),
    source: 'static'
  };

  // Arabic search normalizer (أ إ آ -> ا، ة -> ه، ى -> ي، remove diacritics)
  function normalizeAr(str) {
    return (str || '')
      .toString()
      .toLowerCase()
      .replace(/[\u064B-\u065F\u0670]/g, '')
      .replace(/[أإآ]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/ى/g, 'ي')
      .trim();
  }

  function loadCart() {
    try {
      return JSON.parse(localStorage.getItem(CART_KEY)) || [];
    } catch {
      return [];
    }
  }

  function saveCart() {
    localStorage.setItem(CART_KEY, JSON.stringify(state.cart));
  }

  function showToast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._timer);
    t._timer = setTimeout(() => t.classList.remove('show'), 2200);
  }

  function isSupabaseEnabled() {
    return Boolean(CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY);
  }

  async function fetchFromSupabase(timeoutMs = 3000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const headers = {
      apikey: CFG.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${CFG.SUPABASE_ANON_KEY}`
    };
    try {
      const [catRes, itemRes, settingsRes] = await Promise.all([
        fetch(`${CFG.SUPABASE_URL}/rest/v1/categories?select=*&order=sort_order.asc`, { headers, signal: controller.signal }),
        fetch(`${CFG.SUPABASE_URL}/rest/v1/items?select=*&is_archived=eq.false&order=id.asc`, { headers, signal: controller.signal }),
        fetch(`${CFG.SUPABASE_URL}/rest/v1/store_settings?select=*&limit=1`, { headers, signal: controller.signal })
      ]);
      if (!catRes.ok || !itemRes.ok) throw new Error('Supabase fetch failed');
      const [categories, items, settings] = await Promise.all([
        catRes.json(),
        itemRes.json(),
        settingsRes.ok ? settingsRes.json() : []
      ]);
      return {
        store: (settings && settings[0]) || null,
        categories,
        items
      };
    } finally {
      clearTimeout(timer);
    }
  }

  function reconcileCartWithMenu() {
    if (!state.cart.length || !state.items.length) return;
    const itemMap = new Map(state.items.map(i => [i.id, i]));
    let changed = false;
    const nextCart = [];
    for (const c of state.cart) {
      const live = itemMap.get(c.id);
      if (!live || live.is_archived || live.available === false) {
        changed = true;
        continue;
      }
      const livePrice = Number(live.price);
      if (livePrice !== Number(c.price) || live.name !== c.name) {
        changed = true;
      }
      nextCart.push({ ...c, name: live.name, price: livePrice, qty: Math.min(99, Math.max(1, c.qty)) });
    }
    if (changed) {
      state.cart = nextCart;
      saveCart();
      updateCartUI();
      showToast('تم تحديث أسعار وتوافر الأصناف في سلتك');
    }
  }

  async function loadMenuData() {
    // 1. Stale-While-Revalidate: load static JSON (or local preview) INSTANTLY first
    let loadedLocal = false;
    if (!isSupabaseEnabled()) {
      try {
        const localOverride = localStorage.getItem(LOCAL_MENU_KEY);
        if (localOverride) {
          const parsed = JSON.parse(localOverride);
          if (parsed && Array.isArray(parsed.items)) {
            state.store = parsed.store || {};
            state.categories = parsed.categories || [];
            state.items = parsed.items;
            state.source = 'local-preview';
            loadedLocal = true;
          }
        }
      } catch {}
    }

    if (!loadedLocal) {
      const res = await fetch(CFG.FALLBACK_JSON_URL || 'data/menu.json');
      const data = await res.json();
      state.store = data.store || {};
      state.categories = data.categories || [];
      state.items = data.items || [];
      state.source = 'static';
    }
    reconcileCartWithMenu();
  }

  async function revalidateFromSupabase() {
    if (!isSupabaseEnabled()) return;
    try {
      const live = await fetchFromSupabase(3000);
      if (live.store) state.store = { ...state.store, ...live.store };
      if (live.categories.length) state.categories = live.categories;
      if (live.items.length) state.items = live.items;
      state.source = 'supabase';
      reconcileCartWithMenu();
      applyStoreHeader();
      renderCategories();
      renderBrands();
      renderProducts();
      updateCartUI();
    } catch (err) {
      console.warn('Supabase background refresh skipped, using cached JSON:', err);
    }
  }

  function applyStoreHeader() {
    const s = state.store;
    if (s.name) document.getElementById('storeName').textContent = s.name;
    if (s.bio) document.getElementById('storeBio').textContent = s.bio;
    if (s.logo) document.getElementById('storeLogo').src = s.logo;
    if (s.price_list_date) {
      document.getElementById('lastUpdateBadge').textContent = `آخر تحديث للأسعار: ${s.price_list_date}`;
      document.getElementById('cartDisclaimer').textContent = `* ده طلب مبدئي للتأكيد — الأسعار قابلة للتغيير (آخر تحديث: ${s.price_list_date}).`;
    }
    if (s.branches && s.branches[0]) {
      const b = s.branches[0];
      if (b.address) document.getElementById('footerAddress').textContent = b.address;
      if (b.google_maps_url) document.getElementById('mapsLink').href = b.google_maps_url;
    }

    // Populate WhatsApp dropdown
    const waSelect = document.getElementById('waTargetSelect');
    const targets = CFG.DEFAULT_WHATSAPP || [
      { label: 'واتساب الطلبات 1 (01200478606)', number: '201200478606' },
      { label: 'واتساب الطلبات 2 (01272826200)', number: '201272826200' }
    ];
    waSelect.innerHTML = targets
      .map(t => `<option value="${t.number}">${t.label}</option>`)
      .join('');
  }

  function renderCategories() {
    const bar = document.getElementById('categoriesBar');
    const allCount = state.items.filter(i => !i.is_archived).length;
    const chips = [
      { id: 'all', name: `الكل (${allCount})`, icon: '📋' },
      ...state.categories.map(c => {
        const count = state.items.filter(i => i.category_id === c.id && !i.is_archived).length;
        return { id: c.id, name: `${c.name} (${count})`, icon: c.icon || '📦' };
      })
    ];
    bar.innerHTML = chips
      .map(c => `
        <button class="cat-chip ${state.activeCategory === c.id ? 'active' : ''}" data-cat="${c.id}" role="tab">
          <span>${c.icon}</span>
          <span>${c.name}</span>
        </button>
      `)
      .join('');

    bar.querySelectorAll('.cat-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        state.activeCategory = btn.dataset.cat;
        state.activeBrand = 'all';
        renderCategories();
        renderBrands();
        renderProducts();
      });
    });
  }

  function renderBrands() {
    const bar = document.getElementById('brandsBar');
    const relevant = state.items.filter(i => !i.is_archived && (state.activeCategory === 'all' || i.category_id === state.activeCategory));
    const brands = [...new Set(relevant.map(i => i.brand).filter(Boolean))];
    if (brands.length <= 1) {
      bar.style.display = 'none';
      return;
    }
    bar.style.display = 'flex';
    bar.innerHTML = [
      `<button class="brand-chip ${state.activeBrand === 'all' ? 'active' : ''}" data-brand="all">كل الشركات</button>`,
      ...brands.map(b => `<button class="brand-chip ${state.activeBrand === b ? 'active' : ''}" data-brand="${escapeHtml(b)}">${escapeHtml(b)}</button>`)
    ].join('');

    bar.querySelectorAll('.brand-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        state.activeBrand = btn.dataset.brand;
        renderBrands();
        renderProducts();
      });
    });
  }

  function escapeHtml(str) {
    return (str || '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  }

  function getFilteredItems() {
    const q = normalizeAr(state.search);
    return state.items.filter(item => {
      if (item.is_archived) return false;
      if (state.activeCategory !== 'all' && item.category_id !== state.activeCategory) return false;
      if (state.activeBrand !== 'all' && item.brand !== state.activeBrand) return false;
      if (q) {
        const hay = normalizeAr(`${item.name} ${item.brand} ${(item.variants || []).join(' ')}`);
        return hay.includes(q);
      }
      return true;
    });
  }

  function getSelectedVariant(item) {
    if (!item.variants || !item.variants.length) return '';
    return state.selectedVariants[item.id] || item.variants[0];
  }

  function getCartQty(itemId, variant) {
    const found = state.cart.find(c => c.id === itemId && (c.variant || '') === (variant || ''));
    return found ? found.qty : 0;
  }

  function updateCartItem(item, variant, delta) {
    const idx = state.cart.findIndex(c => c.id === item.id && (c.variant || '') === (variant || ''));
    if (idx === -1 && delta > 0) {
      state.cart.push({
        id: item.id,
        name: item.name,
        brand: item.brand,
        price: Number(item.price),
        variant: variant || '',
        qty: delta
      });
      showToast(`تمت الإضافة: ${item.name}`);
    } else if (idx !== -1) {
      state.cart[idx].qty = Math.min(99, state.cart[idx].qty + delta);
      if (state.cart[idx].qty <= 0) state.cart.splice(idx, 1);
    }
    saveCart();
    updateCartUI();
    renderProducts();
  }

  function renderProducts() {
    const grid = document.getElementById('productsGrid');
    const empty = document.getElementById('emptyState');
    const countEl = document.getElementById('resultsCount');
    const items = getFilteredItems();

    countEl.textContent = `عرض ${items.length} صنف`;

    if (!items.length) {
      grid.innerHTML = '';
      empty.style.display = 'block';
      return;
    }
    empty.style.display = 'none';

    const catIconMap = {};
    state.categories.forEach(c => (catIconMap[c.id] = c.icon || '📦'));

    grid.innerHTML = items.map(item => {
      const icon = catIconMap[item.category_id] || '📦';
      const variant = getSelectedVariant(item);
      const qty = getCartQty(item.id, variant);
      const unavailable = item.available === false;

      const mediaHtml = item.image
        ? `<img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.name)}" loading="lazy" onerror="this.outerHTML='<div class=\\'placeholder-box\\'><span class=\\'placeholder-icon\\'>${icon}</span><span class=\\'placeholder-brand\\'>${escapeHtml(item.brand)}</span></div>'" />`
        : `<div class="placeholder-box"><span class="placeholder-icon">${icon}</span><span class="placeholder-brand">${escapeHtml(item.brand)}</span></div>`;

      const variantsHtml = (item.variants && item.variants.length)
        ? `<div class="variants-wrap">${item.variants.map(v => `
            <button class="variant-btn ${v === variant ? 'selected' : ''}" data-item="${item.id}" data-variant="${escapeHtml(v)}">${escapeHtml(v)}</button>
          `).join('')}</div>`
        : '';

      const actionHtml = unavailable
        ? `<button class="add-btn" disabled>خلصان</button>`
        : qty > 0
          ? `<div class="qty-stepper">
               <button data-act="inc" data-item="${item.id}" aria-label="زيادة">+</button>
               <span>${qty}</span>
               <button data-act="dec" data-item="${item.id}" aria-label="تقليل">−</button>
             </div>`
          : `<button class="add-btn" data-act="inc" data-item="${item.id}">+ أضف</button>`;

      return `
        <article class="product-card ${unavailable ? 'unavailable' : ''}">
          <div class="product-media">
            ${mediaHtml}
            <span class="brand-tag">${escapeHtml(item.brand)}</span>
            ${unavailable ? '<span class="soldout-badge">غير متاح حالياً</span>' : ''}
          </div>
          <div class="product-body">
            <h3 class="product-name">${escapeHtml(item.name)}</h3>
            ${variantsHtml}
            <div class="product-footer">
              <div class="price">${item.price} <small>ج.م</small></div>
              ${actionHtml}
            </div>
          </div>
        </article>
      `;
    }).join('');

    // Wire variant buttons
    grid.querySelectorAll('.variant-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        state.selectedVariants[btn.dataset.item] = btn.dataset.variant;
        renderProducts();
      });
    });

    // Wire cart buttons
    grid.querySelectorAll('[data-act]').forEach(btn => {
      btn.addEventListener('click', () => {
        const item = state.items.find(i => i.id === btn.dataset.item);
        if (!item) return;
        const variant = getSelectedVariant(item);
        updateCartItem(item, variant, btn.dataset.act === 'inc' ? 1 : -1);
      });
    });
  }

  function updateCartUI() {
    const totalQty = state.cart.reduce((s, c) => s + c.qty, 0);
    const totalPrice = state.cart.reduce((s, c) => s + c.price * c.qty, 0);
    const bar = document.getElementById('cartBar');
    document.getElementById('cartCountBadge').textContent = totalQty;
    document.getElementById('cartTotalBar').textContent = `${totalPrice} ج.م`;
    document.getElementById('cartTotalDrawer').textContent = `${totalPrice} ج.م`;
    bar.classList.toggle('visible', totalQty > 0);
    renderCartDrawer();
  }

  function renderCartDrawer() {
    const list = document.getElementById('cartItemsList');
    if (!state.cart.length) {
      list.innerHTML = '<div class="empty-state"><p>السلة فاضية حالياً — اختار الأصناف اللي محتاجها من المنيو.</p></div>';
      return;
    }
    list.innerHTML = state.cart.map((c, idx) => `
      <div class="cart-item">
        <div class="cart-item-info">
          <div class="cart-item-name">${escapeHtml(c.name)} ${c.variant ? `<span style="color:var(--primary)">(${escapeHtml(c.variant)})</span>` : ''}</div>
          <div class="cart-item-meta">${escapeHtml(c.brand)} • ${c.price} ج.م × ${c.qty} = <strong>${c.price * c.qty} ج.م</strong></div>
        </div>
        <div class="qty-stepper">
          <button data-cidx="${idx}" data-cdelta="1">+</button>
          <span>${c.qty}</span>
          <button data-cidx="${idx}" data-cdelta="-1">−</button>
        </div>
      </div>
    `).join('');

    list.querySelectorAll('[data-cidx]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.cidx);
        const delta = Number(btn.dataset.cdelta);
        state.cart[idx].qty += delta;
        if (state.cart[idx].qty <= 0) state.cart.splice(idx, 1);
        saveCart();
        updateCartUI();
        renderProducts();
      });
    });
  }

  async function logOrder(orderPayload) {
    // Log to Supabase if configured (keeps DB active + saves analytics)
    if (isSupabaseEnabled()) {
      try {
        await fetch(`${CFG.SUPABASE_URL}/rest/v1/orders`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: CFG.SUPABASE_ANON_KEY,
            Authorization: `Bearer ${CFG.SUPABASE_ANON_KEY}`,
            Prefer: 'return=minimal'
          },
          body: JSON.stringify(orderPayload)
        });
      } catch (e) {
        console.warn('Order log failed:', e);
      }
    }
    // Also log locally for preview
    try {
      const orders = JSON.parse(localStorage.getItem(LOCAL_ORDERS_KEY)) || [];
      orders.unshift({ ...orderPayload, created_at: new Date().toISOString() });
      localStorage.setItem(LOCAL_ORDERS_KEY, JSON.stringify(orders.slice(0, 50)));
    } catch {}
  }

  async function sendWhatsAppOrder() {
    if (!state.cart.length) return;
    let targetNumber = (document.getElementById('waTargetSelect').value || '201200478606').replace(/\D/g, '');
    if (targetNumber.startsWith('0')) targetNumber = `2${targetNumber}`;
    const customerName = document.getElementById('customerName').value.trim().slice(0, 120);
    const notes = document.getElementById('customerNotes').value.trim().slice(0, 300);
    const totalPrice = state.cart.reduce((s, c) => s + c.price * c.qty, 0);
    const updateDate = state.store.price_list_date || '2026-04-01';
    const orderSource = new URLSearchParams(window.location.search).get('src') || 'web';

    const lines = [
      '🛒 *طلب مبدئي — الأمير للتجارة والتوزيع*',
      customerName ? `👤 الاسم: ${customerName}` : null,
      '━━━━━━━━━━━━━━',
      ...state.cart.map((c, i) => `${i + 1}. ${c.name}${c.variant ? ` (${c.variant})` : ''} × ${c.qty} = ${c.price * c.qty} ج.م`),
      '━━━━━━━━━━━━━━',
      `💰 *الإجمالي التقديري: ${totalPrice} ج.م*`,
      notes ? `📝 ملاحظات: ${notes}` : null,
      `_الأسعار قابلة للتغيير • آخر تحديث: ${updateDate}_`
    ].filter(Boolean);

    const message = lines.join('\n');
    const url = `https://wa.me/${targetNumber}?text=${encodeURIComponent(message)}`;

    // Race order logging against 1.5s timeout, then navigate via location.href (works reliably on iOS Safari)
    await Promise.race([
      logOrder({
        customer_name: customerName || null,
        notes: notes || null,
        whatsapp_target: targetNumber,
        source: orderSource,
        items: state.cart,
        total_price: totalPrice
      }).catch(() => {}),
      new Promise(r => setTimeout(r, 1500))
    ]);

    window.location.href = url;
  }

  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY) || 'light';
    document.documentElement.setAttribute('data-theme', saved);
    document.getElementById('themeBtn').textContent = saved === 'dark' ? '☀️' : '🌙';
    document.getElementById('themeBtn').addEventListener('click', () => {
      const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      localStorage.setItem(THEME_KEY, next);
      document.getElementById('themeBtn').textContent = next === 'dark' ? '☀️' : '🌙';
    });
  }

  function initQR() {
    const overlay = document.getElementById('qrOverlay');
    const qrImg = document.getElementById('qrImg');
    const dlBtn = document.getElementById('downloadQrBtn');

    document.getElementById('qrBtn').addEventListener('click', () => {
      const baseUrl = window.location.href.split('#')[0].split('?')[0];
      const pageUrl = `${baseUrl}?src=qr`;
      const qrApi = `https://api.qrserver.com/v1/create-qr-code/?size=300x300&margin=10&data=${encodeURIComponent(pageUrl)}`;
      qrImg.src = qrApi;
      dlBtn.href = qrApi;
      overlay.classList.add('open');
    });

    document.getElementById('closeQrBtn').addEventListener('click', () => overlay.classList.remove('open'));
    overlay.addEventListener('click', e => { if (e.target === overlay) overlay.classList.remove('open'); });
    document.getElementById('copyLinkBtn').addEventListener('click', () => {
      navigator.clipboard?.writeText(window.location.href.split('#')[0]);
      showToast('تم نسخ رابط المنيو!');
    });
  }

  function initEvents() {
    const searchInput = document.getElementById('searchInput');
    const clearBtn = document.getElementById('clearSearch');

    searchInput.addEventListener('input', () => {
      state.search = searchInput.value;
      clearBtn.classList.toggle('visible', Boolean(state.search));
      renderProducts();
    });

    clearBtn.addEventListener('click', () => {
      state.search = '';
      searchInput.value = '';
      clearBtn.classList.remove('visible');
      renderProducts();
      searchInput.focus();
    });

    const cartOverlay = document.getElementById('cartOverlay');
    document.getElementById('cartBar').addEventListener('click', () => cartOverlay.classList.add('open'));
    document.getElementById('closeCartBtn').addEventListener('click', () => cartOverlay.classList.remove('open'));
    cartOverlay.addEventListener('click', e => { if (e.target === cartOverlay) cartOverlay.classList.remove('open'); });
    document.getElementById('clearCartBtn').addEventListener('click', () => {
      if (!state.cart.length) return;
      state.cart = [];
      saveCart();
      updateCartUI();
      renderProducts();
      showToast('تم تفريغ السلة');
    });
    document.getElementById('sendWhatsappBtn').addEventListener('click', sendWhatsAppOrder);
  }

  async function init() {
    initTheme();
    initQR();
    initEvents();
    await loadMenuData();
    applyStoreHeader();
    renderCategories();
    renderBrands();
    renderProducts();
    updateCartUI();
    revalidateFromSupabase();
  }

  init();
})();
