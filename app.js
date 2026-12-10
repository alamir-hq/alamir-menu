(() => {
  const CFG = window.ALAMIR_CONFIG || {};
  const CART_KEY = 'alamir_cart_v1';
  const LOCAL_MENU_KEY = 'alamir_local_menu_v1';
  const LOCAL_ORDERS_KEY = 'alamir_local_orders_v1';
  const THEME_KEY = 'alamir_theme_v1';
  const BATCH_SIZE = 24;

  let state = {
    store: {},
    categories: [],
    items: [],
    filteredItems: [],
    renderedCount: 0,
    activeCategory: 'all',
    activeBrand: 'all',
    search: '',
    selectedVariants: {},
    cart: loadCart(),
    source: 'static'
  };

  let catIconMap = {};
  let loadMoreObserver = null;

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

  function escapeHtml(str) {
    return (str || '').toString().replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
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

  function getWhatsAppTargets() {
    const s = state.store;
    if (Array.isArray(s.whatsapp_numbers) && s.whatsapp_numbers.length) {
      return s.whatsapp_numbers.filter(w => w && w.number);
    }
    return CFG.DEFAULT_WHATSAPP || [
      { label: 'واتساب الطلبات 1 (01200478606)', number: '201200478606' },
      { label: 'واتساب الطلبات 2 (01272826200)', number: '201272826200' }
    ];
  }

  function formatWaDigits(num) {
    let digits = (num || '').toString().replace(/\D/g, '');
    if (digits.startsWith('0')) digits = `2${digits}`;
    return digits;
  }

  function applyStoreHeader() {
    const s = state.store;
    if (s.name) {
      document.getElementById('storeName').textContent = s.name;
      document.title = `${s.name} — المنيو الإلكتروني`;
    }
    if (s.bio) document.getElementById('storeBio').textContent = s.bio;
    const logoEl = document.getElementById('storeLogo');
    if (s.logo && logoEl) {
      logoEl.src = s.logo;
      logoEl.style.display = 'block';
    }
    if (s.price_list_date) {
      document.getElementById('lastUpdateBadge').textContent = `آخر تحديث للأسعار: ${s.price_list_date}`;
      document.getElementById('cartDisclaimer').textContent = `* ده طلب مبدئي للتأكيد — الأسعار قابلة للتغيير (آخر تحديث: ${s.price_list_date}).`;
    }

    const address = s.address || (s.branches && s.branches[0] && s.branches[0].address) || '';
    const mapsUrl = s.maps_url || (s.branches && s.branches[0] && s.branches[0].google_maps_url) || '';
    const phone = s.phone || (s.phones && s.phones[0]) || '';
    const fbUrl = s.facebook_url || '';
    const igUrl = s.instagram_url || s.instagram || '';

    if (address) document.getElementById('footerAddress').textContent = address;

    const mapsEl = document.getElementById('mapsLink');
    if (mapsUrl) { mapsEl.href = mapsUrl; mapsEl.style.display = 'inline-flex'; } else { mapsEl.style.display = 'none'; }

    const phoneEl = document.getElementById('phoneLink');
    if (phone) { phoneEl.href = `tel:${phone}`; phoneEl.textContent = `📞 ${phone}`; phoneEl.style.display = 'inline-flex'; } else { phoneEl.style.display = 'none'; }

    const fbEl = document.getElementById('fbLink');
    if (fbUrl) { fbEl.href = fbUrl; fbEl.style.display = 'inline-flex'; } else { fbEl.style.display = 'none'; }

    const igEl = document.getElementById('igLink');
    if (igUrl) { igEl.href = igUrl; igEl.style.display = 'inline-flex'; } else { igEl.style.display = 'none'; }

    const targets = getWhatsAppTargets();
    const waDirectEl = document.getElementById('waDirectLink');
    if (targets.length) {
      waDirectEl.href = `https://wa.me/${formatWaDigits(targets[0].number)}`;
      waDirectEl.style.display = 'inline-flex';
    } else {
      waDirectEl.style.display = 'none';
    }

    const waSelect = document.getElementById('waTargetSelect');
    waSelect.innerHTML = targets
      .map(t => `<option value="${escapeHtml(formatWaDigits(t.number))}">${escapeHtml(t.label || t.number)}</option>`)
      .join('');
    waSelect.style.display = targets.length > 1 ? 'block' : 'none';
  }

  function renderCategories() {
    const bar = document.getElementById('categoriesBar');
    catIconMap = {};
    state.categories.forEach(c => (catIconMap[c.id] = c.icon || '📦'));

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
        <button class="cat-chip ${state.activeCategory === c.id ? 'active' : ''}" data-cat="${escapeHtml(c.id)}" role="tab">
          <span>${c.icon}</span>
          <span>${escapeHtml(c.name)}</span>
        </button>
      `)
      .join('');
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

  function buildCardHtml(item) {
    const icon = catIconMap[item.category_id] || '📦';
    const variant = getSelectedVariant(item);
    const qty = getCartQty(item.id, variant);
    const unavailable = item.available === false;

    const mediaHtml = item.image
      ? `<img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.name)}" loading="lazy" decoding="async" onerror="this.outerHTML='<div class=\\'placeholder-box\\'><span class=\\'placeholder-icon\\'>${icon}</span><span class=\\'placeholder-brand\\'>${escapeHtml(item.brand)}</span></div>'" />`
      : `<div class="placeholder-box"><span class="placeholder-icon">${icon}</span><span class="placeholder-brand">${escapeHtml(item.brand)}</span></div>`;

    const variantsHtml = (item.variants && item.variants.length)
      ? `<div class="variants-wrap">${item.variants.map(v => `
          <button class="variant-btn ${v === variant ? 'selected' : ''}" data-item="${escapeHtml(item.id)}" data-variant="${escapeHtml(v)}">${escapeHtml(v)}</button>
        `).join('')}</div>`
      : '';

    const actionHtml = unavailable
      ? `<button class="add-btn" disabled>خلصان</button>`
      : qty > 0
        ? `<div class="qty-stepper">
             <button data-act="inc" data-item="${escapeHtml(item.id)}" aria-label="زيادة">+</button>
             <span>${qty}</span>
             <button data-act="dec" data-item="${escapeHtml(item.id)}" aria-label="تقليل">−</button>
           </div>`
        : `<button class="add-btn" data-act="inc" data-item="${escapeHtml(item.id)}">+ أضف</button>`;

    return `
      <article class="product-card ${unavailable ? 'unavailable' : ''}" data-card-id="${escapeHtml(item.id)}">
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
  }

  function updateSingleCard(itemId) {
    const cardEl = document.querySelector(`[data-card-id="${CSS.escape(itemId)}"]`);
    const item = state.items.find(i => i.id === itemId);
    if (!cardEl || !item) return;
    const temp = document.createElement('div');
    temp.innerHTML = buildCardHtml(item).trim();
    cardEl.replaceWith(temp.firstElementChild);
  }

  function appendNextBatch() {
    const grid = document.getElementById('productsGrid');
    const next = state.filteredItems.slice(state.renderedCount, state.renderedCount + BATCH_SIZE);
    if (!next.length) return;
    grid.insertAdjacentHTML('beforeend', next.map(buildCardHtml).join(''));
    state.renderedCount += next.length;
  }

  function renderProducts() {
    const grid = document.getElementById('productsGrid');
    const empty = document.getElementById('emptyState');
    const countEl = document.getElementById('resultsCount');

    state.filteredItems = getFilteredItems();
    state.renderedCount = 0;
    countEl.textContent = `عرض ${state.filteredItems.length} صنف`;

    if (!state.filteredItems.length) {
      grid.innerHTML = '';
      empty.style.display = 'block';
      return;
    }
    empty.style.display = 'none';
    grid.innerHTML = '';
    appendNextBatch();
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
    updateSingleCard(item.id);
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
  }

  async function logOrder(orderPayload) {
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
    try {
      const orders = JSON.parse(localStorage.getItem(LOCAL_ORDERS_KEY)) || [];
      orders.unshift({ ...orderPayload, created_at: new Date().toISOString() });
      localStorage.setItem(LOCAL_ORDERS_KEY, JSON.stringify(orders.slice(0, 50)));
    } catch {}
  }

  async function sendWhatsAppOrder() {
    if (!state.cart.length) return;
    const targets = getWhatsAppTargets();
    const rawTarget = document.getElementById('waTargetSelect').value || (targets[0] && targets[0].number) || '201200478606';
    const targetNumber = formatWaDigits(rawTarget);
    const customerName = document.getElementById('customerName').value.trim().slice(0, 120);
    const notes = document.getElementById('customerNotes').value.trim().slice(0, 300);
    const totalPrice = state.cart.reduce((s, c) => s + c.price * c.qty, 0);
    const updateDate = state.store.price_list_date || '2026-04-01';
    const orderSource = new URLSearchParams(window.location.search).get('src') || 'web';
    const storeName = state.store.name || 'الأمير للتجارة والتوزيع';

    const lines = [
      `🛒 *طلب مبدئي — ${storeName}*`,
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

  function initInfiniteScroll() {
    const sentinel = document.getElementById('loadMoreSentinel');
    if (!sentinel || !('IntersectionObserver' in window)) return;
    loadMoreObserver = new IntersectionObserver(entries => {
      if (entries[0].isIntersecting && state.renderedCount < state.filteredItems.length) {
        appendNextBatch();
      }
    }, { rootMargin: '500px 0px' });
    loadMoreObserver.observe(sentinel);
  }

  function initEvents() {
    const searchInput = document.getElementById('searchInput');
    const clearBtn = document.getElementById('clearSearch');
    let searchTimer = null;

    searchInput.addEventListener('input', () => {
      clearBtn.classList.toggle('visible', Boolean(searchInput.value));
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        state.search = searchInput.value;
        renderProducts();
      }, 120);
    });

    clearBtn.addEventListener('click', () => {
      state.search = '';
      searchInput.value = '';
      clearBtn.classList.remove('visible');
      renderProducts();
      searchInput.focus();
    });

    // Event delegation for categories
    document.getElementById('categoriesBar').addEventListener('click', e => {
      const btn = e.target.closest('.cat-chip');
      if (!btn) return;
      state.activeCategory = btn.dataset.cat;
      state.activeBrand = 'all';
      renderCategories();
      renderBrands();
      renderProducts();
    });

    // Event delegation for brands
    document.getElementById('brandsBar').addEventListener('click', e => {
      const btn = e.target.closest('.brand-chip');
      if (!btn) return;
      state.activeBrand = btn.dataset.brand;
      renderBrands();
      renderProducts();
    });

    // Event delegation for products grid (zero per-card listener overhead!)
    document.getElementById('productsGrid').addEventListener('click', e => {
      const vBtn = e.target.closest('.variant-btn');
      if (vBtn) {
        state.selectedVariants[vBtn.dataset.item] = vBtn.dataset.variant;
        updateSingleCard(vBtn.dataset.item);
        return;
      }
      const actBtn = e.target.closest('[data-act]');
      if (actBtn) {
        const item = state.items.find(i => i.id === actBtn.dataset.item);
        if (!item) return;
        const variant = getSelectedVariant(item);
        updateCartItem(item, variant, actBtn.dataset.act === 'inc' ? 1 : -1);
      }
    });

    // Event delegation for cart drawer
    document.getElementById('cartItemsList').addEventListener('click', e => {
      const btn = e.target.closest('[data-cidx]');
      if (!btn) return;
      const idx = Number(btn.dataset.cidx);
      const delta = Number(btn.dataset.cdelta);
      const itemId = state.cart[idx].id;
      state.cart[idx].qty = Math.min(99, state.cart[idx].qty + delta);
      if (state.cart[idx].qty <= 0) state.cart.splice(idx, 1);
      saveCart();
      updateCartUI();
      updateSingleCard(itemId);
    });

    const cartOverlay = document.getElementById('cartOverlay');
    document.getElementById('cartBar').addEventListener('click', () => cartOverlay.classList.add('open'));
    document.getElementById('closeCartBtn').addEventListener('click', () => cartOverlay.classList.remove('open'));
    cartOverlay.addEventListener('click', e => { if (e.target === cartOverlay) cartOverlay.classList.remove('open'); });
    document.getElementById('clearCartBtn').addEventListener('click', () => {
      if (!state.cart.length) return;
      const ids = state.cart.map(c => c.id);
      state.cart = [];
      saveCart();
      updateCartUI();
      ids.forEach(updateSingleCard);
      showToast('تم تفريغ السلة');
    });
    document.getElementById('sendWhatsappBtn').addEventListener('click', sendWhatsAppOrder);
  }

  async function init() {
    initTheme();
    initEvents();
    initInfiniteScroll();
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
