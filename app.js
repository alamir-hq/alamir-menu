(() => {
  const CFG = window.ALAMIR_CONFIG || {};
  const CART_KEY = 'alamir_cart_v1';
  const LAST_ORDER_KEY = 'alamir_last_order_v1';
  const CUSTOMER_KEY = 'alamir_customer_v1';
  const LOCAL_ORDERS_KEY = 'alamir_local_orders_v1';
  const BATCH_SIZE = 24;

  const CAT_HERO_IMG = {
    strips_crispy: 'assets/images/fb/cordon_bleu.jpg',
    burgers: 'assets/images/wa/justfrozen_burger.jpg',
    frozen_meats: 'assets/images/fb/kofta_just_frozen.jpg',
    seafood: 'assets/images/fb/fish_fillet_welatain.jpg',
    fries: 'assets/images/wa/fries_crinkle.jpg',
    cheeses: 'assets/images/wa/mozzarella_stretchy.jpg',
    savory_sauces: 'assets/images/fb/good_france_sauces.jpg',
    cooking_sauces: 'assets/images/wa/tayebat_pomegranate_1l.jpg',
    chocolate_topping: 'assets/images/wa/rotus_spread_350.jpg',
    biscuits_desserts: 'assets/images/wa/mychef_donuts.jpg',
    bakery: 'assets/images/wa/kaiser_sesame.jpg',
    pastry_bayoumi: 'assets/images/wa/bayoumi_sambosa.jpg',
    ice_cream: 'assets/images/wa/icecream_vanilla.jpg',
    spices: 'assets/images/wa/weals_seven_spices.jpg',
    pantry_misc: 'assets/images/official/heinz_tuna_chunks.jpg'
  };

  let state = {
    store: {},
    categories: [],
    items: [],
    filtered: [],
    rendered: 0,
    screen: 'home',
    activeCat: 'all',
    activeBrand: 'all',
    availOnly: false,
    search: '',
    selectedVariants: {},
    cart: loadJson(CART_KEY, []),
    fromCacheOnly: false
  };

  let catIconMap = {};

  function loadJson(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
  }
  function saveJson(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
  }
  function normalizeAr(s) {
    return (s || '').toString().toLowerCase()
      .replace(/[\u064B-\u065F\u0670]/g, '')
      .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').trim();
  }
  function escapeHtml(s) {
    return (s || '').toString().replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  }
  function showToast(msg) {
    const t = document.getElementById('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._tm);
    t._tm = setTimeout(() => t.classList.remove('show'), 2100);
  }
  function formatWaDigits(num) {
    let d = (num || '').toString().replace(/\D/g, '');
    if (d.startsWith('0')) d = `2${d}`;
    return d;
  }
  function isSupabaseEnabled() {
    return Boolean(CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY);
  }
  function getWaTargets() {
    const s = state.store;
    if (Array.isArray(s.whatsapp_numbers) && s.whatsapp_numbers.length) {
      return s.whatsapp_numbers.filter(w => w && w.number);
    }
    return CFG.DEFAULT_WHATSAPP || [{ label: 'واتساب الطلبات', number: '201200478606' }];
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
      if (livePrice !== Number(c.price) || live.name !== c.name) changed = true;
      nextCart.push({ ...c, name: live.name, price: livePrice, qty: Math.min(99, Math.max(1, c.qty)) });
    }
    if (changed) {
      state.cart = nextCart;
      saveJson(CART_KEY, state.cart);
      updateCartUI();
      showToast('تم تحديث أسعار وتوافر الأصناف في سلتك');
    }
  }

  async function loadData() {
    const res = await fetch(CFG.FALLBACK_JSON_URL || 'data/menu.json');
    const data = await res.json();
    state.store = data.store || {};
    state.categories = data.categories || [];
    state.items = data.items || [];
    reconcileCartWithMenu();
    renderAll();
    applyRouteFromHash();

    if (isSupabaseEnabled()) {
      const ctrl = new AbortController();
      const tm = setTimeout(() => ctrl.abort(), 3500);
      const headers = { apikey: CFG.SUPABASE_ANON_KEY, Authorization: `Bearer ${CFG.SUPABASE_ANON_KEY}` };
      try {
        const [cRes, iRes, sRes] = await Promise.all([
          fetch(`${CFG.SUPABASE_URL}/rest/v1/categories?select=*&order=sort_order.asc`, { headers, signal: ctrl.signal }),
          fetch(`${CFG.SUPABASE_URL}/rest/v1/items?select=*&is_archived=eq.false&order=id.asc`, { headers, signal: ctrl.signal }),
          fetch(`${CFG.SUPABASE_URL}/rest/v1/store_settings?select=*&limit=1`, { headers, signal: ctrl.signal })
        ]);
        if (cRes.ok && iRes.ok) {
          const [cats, items, sets] = await Promise.all([cRes.json(), iRes.json(), sRes.ok ? sRes.json() : []]);
          if (sets && sets[0]) state.store = { ...state.store, ...sets[0] };
          if (cats.length) state.categories = cats;
          if (items.length) state.items = items;
          state.fromCacheOnly = false;
          reconcileCartWithMenu();
          renderAll();
        }
      } catch {
        state.fromCacheOnly = true;
        applyStoreInfo();
      } finally {
        clearTimeout(tm);
      }
    }
  }

  function applyStoreInfo() {
    const s = state.store;
    if (s.name) {
      document.getElementById('storeName').textContent = s.name;
      document.title = `${s.name} — المنيو الإلكتروني`;
    }
    if (s.bio) document.getElementById('heroBio').textContent = s.bio;
    if (s.logo) document.getElementById('storeLogo').src = s.logo;

    const phone = s.phone || (s.phones && s.phones[0]) || '01200478606';
    const fabCall = document.getElementById('fabCall');
    if (fabCall) fabCall.href = `tel:${phone}`;

    const addr = s.address || (s.branches && s.branches[0] && s.branches[0].address) || '';
    if (addr) document.getElementById('storyAddress').textContent = addr;

    const maps = s.maps_url || (s.branches && s.branches[0] && s.branches[0].google_maps_url) || '';
    const mapsEl = document.getElementById('mapsLink');
    if (mapsEl) {
      if (maps) { mapsEl.href = maps; mapsEl.style.display = 'inline-flex'; }
      else { mapsEl.style.display = 'none'; }
    }

    const fbEl = document.getElementById('storyFbBtn');
    if (fbEl) {
      if (s.facebook_url) { fbEl.href = s.facebook_url; fbEl.style.display = 'inline-flex'; }
      else { fbEl.style.display = 'none'; }
    }

    const igUrl = s.instagram_url || s.instagram || '';
    const igEl = document.getElementById('storyIgBtn');
    if (igEl) {
      if (igUrl) { igEl.href = igUrl; igEl.style.display = 'inline-flex'; }
      else { igEl.style.display = 'none'; }
    }

    const dt = s.price_list_date || '2026-04-01';
    const cacheTag = state.fromCacheOnly ? ' (نسخة محفوظة)' : '';
    document.getElementById('homeUpdateDate').textContent = `آخر تحديث للأسعار: ${dt}${cacheTag}`;
    document.getElementById('menuUpdateDate').textContent = `آخر تحديث للأسعار: ${dt}${cacheTag}`;
    document.getElementById('cartDisclaimer').textContent = `* ده طلب مبدئي للتأكيد — الأسعار قابلة للتغيير (آخر تحديث: ${dt}).`;

    const targets = getWaTargets();
    const fabWa = document.getElementById('fabWa');
    if (fabWa && targets.length) fabWa.href = `https://wa.me/${formatWaDigits(targets[0].number)}`;

    const sel = document.getElementById('waTargetSelect');
    sel.innerHTML = targets.map(t => `<option value="${escapeHtml(formatWaDigits(t.number))}">${escapeHtml(t.label || t.number)}</option>`).join('');
    sel.style.display = targets.length > 1 ? 'block' : 'none';

    const lastOrder = loadJson(LAST_ORDER_KEY, null);
    const reorderBtn = document.getElementById('reorderBtn');
    if (reorderBtn) {
      reorderBtn.style.display = (lastOrder && Array.isArray(lastOrder) && lastOrder.length) ? 'inline-flex' : 'none';
    }
  }

  function getSelectedVariant(item) {
    if (!item.variants || !item.variants.length) return '';
    return state.selectedVariants[item.id] || item.variants[0];
  }
  function getQtyInCart(itemId, variant) {
    const found = state.cart.find(c => c.id === itemId && (c.variant || '') === (variant || ''));
    return found ? found.qty : 0;
  }

  function buildItemCard(item, showStar = false) {
    const icon = catIconMap[item.category_id] || '📦';
    const variant = getSelectedVariant(item);
    const qty = getQtyInCart(item.id, variant);
    const sold = item.available === false;

    const media = item.image
      ? `<img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.name)}" data-fb-icon="${escapeHtml(icon)}" data-fb-brand="${escapeHtml(item.brand)}" loading="lazy" decoding="async" />`
      : `<div class="item-placeholder"><span class="ph-ico">${icon}</span><span class="ph-brand">${escapeHtml(item.brand)}</span></div>`;

    const variantSel = (item.variants && item.variants.length)
      ? `<select class="variant-select" data-vsel="${escapeHtml(item.id)}">${item.variants.map(v => `<option value="${escapeHtml(v)}" ${v === variant ? 'selected' : ''}>${escapeHtml(v)}</option>`).join('')}</select>`
      : '';

    let actionHtml;
    if (sold) {
      actionHtml = `<button class="add" disabled>×</button>`;
    } else if (qty > 0) {
      actionHtml = `
        <div class="card-stepper">
          <button data-act="inc" data-item="${escapeHtml(item.id)}" aria-label="زيادة">+</button>
          <span>${qty}</span>
          <button data-act="dec" data-item="${escapeHtml(item.id)}" aria-label="تقليل">−</button>
        </div>`;
    } else {
      actionHtml = `<button class="add" data-act="inc" data-item="${escapeHtml(item.id)}" aria-label="أضف للسلة">＋</button>`;
    }

    return `
      <article class="item ${sold ? 'sold-out' : ''}" data-card="${escapeHtml(item.id)}">
        <div class="item-photo-wrap">
          ${media}
          <span class="badge">${escapeHtml(item.brand)}</span>
          ${showStar ? '<span class="feat-badge">⭐ مميز</span>' : ''}
          ${sold ? '<span class="badge sold">خلصان</span>' : ''}
        </div>
        <div class="itemtop">
          <h4>${escapeHtml(item.name)}</h4>
        </div>
        <div class="itembottom">
          ${variantSel}
          <span class="price">${item.price} ج</span>
          ${actionHtml}
        </div>
      </article>
    `;
  }

  function renderBestsellers() {
    const sec = document.getElementById('bestsellersSec');
    const rail = document.getElementById('bestsellersRail');
    const heading = document.getElementById('bestsellersHeading');
    const show = state.store.show_bestsellers !== false;
    const featured = state.items.filter(i => !i.is_archived && i.available !== false && i.is_featured);

    if (!show || !featured.length) {
      sec.style.display = 'none';
      return;
    }
    sec.style.display = 'block';
    heading.textContent = state.store.bestsellers_title || '🔥 الأكثر مبيعاً وعروض الأمير';
    rail.innerHTML = featured.map(i => buildItemCard(i, true)).join('');
  }

  function renderHomeCats() {
    catIconMap = {};
    state.categories.forEach(c => (catIconMap[c.id] = c.icon || '📦'));

    const grid = document.getElementById('homeCatsGrid');
    grid.innerHTML = state.categories.map(c => {
      const count = state.items.filter(i => !i.is_archived && i.category_id === c.id).length;
      const img = CAT_HERO_IMG[c.id] || state.items.find(i => i.category_id === c.id && i.image)?.image || '';
      return `
        <button class="home-cat" data-open-cat="${escapeHtml(c.id)}">
          ${img ? `<img src="${escapeHtml(img)}" alt="${escapeHtml(c.name)}" loading="lazy" decoding="async" />` : `<div class="home-cat-fallback">${c.icon || '📦'}</div>`}
          <div class="home-cat-shade"></div>
          <div class="home-cat-info">
            <h3>${escapeHtml(c.name)}</h3>
            <span>${count} صنف</span>
          </div>
          <div class="home-cat-arrow">←</div>
        </button>
      `;
    }).join('');
  }

  // Hash Routing (Fixes Mobile Browser Back Button & Enables Deep Links like #cat=sauces)
  function pushHash(hashStr) {
    if (window.location.hash !== hashStr) {
      history.pushState(null, '', hashStr || window.location.pathname + window.location.search);
    }
  }

  function openMenuScreen(catId = 'all', presetSearch = '', updateHistory = true) {
    state.screen = 'menu';
    state.activeCat = catId;
    state.activeBrand = 'all';
    if (presetSearch) {
      state.search = presetSearch;
      document.getElementById('searchInput').value = presetSearch;
      document.getElementById('clearSearch').classList.add('visible');
    } else {
      state.search = '';
      document.getElementById('searchInput').value = '';
      document.getElementById('clearSearch').classList.remove('visible');
    }
    document.getElementById('cartOverlay').classList.remove('show');
    document.getElementById('homeScreen').style.display = 'none';
    document.getElementById('menuScreen').style.display = 'block';
    if (updateHistory) pushHash(`#cat=${encodeURIComponent(catId)}`);
    window.scrollTo(0, 0);
    renderSidebar();
    renderBanner();
    renderBrands();
    renderFoodGrid();
  }

  function openHomeScreen(updateHistory = true) {
    state.screen = 'home';
    document.getElementById('cartOverlay').classList.remove('show');
    document.getElementById('menuScreen').style.display = 'none';
    document.getElementById('homeScreen').style.display = 'block';
    document.getElementById('homeSearchInput').value = '';
    if (updateHistory) pushHash('');
    window.scrollTo(0, 0);
    renderBestsellers();
  }

  function openCartDrawer(updateHistory = true) {
    document.getElementById('cartOverlay').classList.add('show');
    if (updateHistory) pushHash('#cart');
  }

  function closeCartDrawer(updateHistory = true) {
    document.getElementById('cartOverlay').classList.remove('show');
    if (updateHistory && window.location.hash === '#cart') {
      history.back();
    }
  }

  function applyRouteFromHash() {
    const h = window.location.hash || '';
    if (h === '#cart') {
      openCartDrawer(false);
      return;
    }
    document.getElementById('cartOverlay').classList.remove('show');
    if (h.startsWith('#cat=')) {
      const catId = decodeURIComponent(h.slice(5)) || 'all';
      openMenuScreen(catId, '', false);
    } else {
      openHomeScreen(false);
    }
  }

  function renderSidebar() {
    const list = document.getElementById('sideList');
    const allBtn = `
      <button class="side-link ${state.activeCat === 'all' ? 'active' : ''}" data-side-cat="all">
        <span class="side-thumb">📋</span>
        <span>الكل</span>
      </button>`;
    const catBtns = state.categories.map(c => {
      const img = CAT_HERO_IMG[c.id] || state.items.find(i => i.category_id === c.id && i.image)?.image || '';
      const thumb = img
        ? `<img class="side-thumb" src="${escapeHtml(img)}" alt="" loading="lazy" decoding="async" />`
        : `<span class="side-thumb">${c.icon || '📦'}</span>`;
      return `
        <button class="side-link ${state.activeCat === c.id ? 'active' : ''}" data-side-cat="${escapeHtml(c.id)}">
          ${thumb}
          <span>${escapeHtml(c.name)}</span>
        </button>`;
    }).join('');
    list.innerHTML = allBtn + catBtns;
  }

  function renderBanner() {
    const titleEl = document.getElementById('catBannerTitle');
    const subEl = document.getElementById('catBannerSub');
    const imgEl = document.getElementById('catBannerImg');
    if (state.search.trim()) {
      titleEl.textContent = `نتائج البحث: "${state.search.trim()}"`;
      subEl.textContent = `عرض ${state.filtered.length} صنف مطابق في كل الأقسام`;
      imgEl.src = 'assets/images/fb/cover.jpg';
      return;
    }
    if (state.activeCat === 'all') {
      titleEl.textContent = 'كل أصناف المنيو';
      subEl.textContent = `${state.items.filter(i => !i.is_archived).length} صنف — اختار وضيف للسلة`;
      imgEl.src = 'assets/images/fb/cover.jpg';
    } else {
      const cat = state.categories.find(c => c.id === state.activeCat);
      const count = state.items.filter(i => !i.is_archived && i.category_id === state.activeCat).length;
      titleEl.textContent = cat ? `${cat.icon || ''} ${cat.name}` : 'المنيو';
      subEl.textContent = `${count} صنف — اختار أصنافك وضيفها للسلة`;
      imgEl.src = CAT_HERO_IMG[state.activeCat] || 'assets/images/fb/cover.jpg';
    }
  }

  function getCatOrderMap() {
    const m = new Map();
    state.categories.forEach((c, idx) => m.set(c.id, typeof c.sort_order === 'number' ? c.sort_order : idx));
    return m;
  }

  function renderBrands() {
    const wrap = document.getElementById('brandPills');
    if (state.search.trim()) {
      wrap.style.display = 'none';
      return;
    }
    const catOrder = getCatOrderMap();
    const rel = state.items
      .filter(i => !i.is_archived && (state.activeCat === 'all' || i.category_id === state.activeCat))
      .sort((a, b) => ((catOrder.get(a.category_id) ?? 999) - (catOrder.get(b.category_id) ?? 999)) || a.id.localeCompare(b.id));
    const brands = [...new Set(rel.map(i => i.brand).filter(Boolean))];
    if (brands.length <= 1) {
      wrap.style.display = 'none';
      return;
    }
    wrap.style.display = 'flex';
    wrap.innerHTML = [
      `<button class="brand-pill ${state.activeBrand === 'all' ? 'active' : ''}" data-brand="all">الكل</button>`,
      ...brands.map(b => `<button class="brand-pill ${state.activeBrand === b ? 'active' : ''}" data-brand="${escapeHtml(b)}">${escapeHtml(b)}</button>`)
    ].join('');
  }

  function getFiltered() {
    const q = normalizeAr(state.search);
    const catOrder = getCatOrderMap();
    return state.items.filter(i => {
      if (i.is_archived) return false;
      if (state.availOnly && i.available === false) return false;
      if (!q) {
        if (state.activeCat !== 'all' && i.category_id !== state.activeCat) return false;
        if (state.activeBrand !== 'all' && i.brand !== state.activeBrand) return false;
      } else {
        const hay = normalizeAr(`${i.name} ${i.brand} ${(i.variants || []).join(' ')}`);
        if (!hay.includes(q)) return false;
      }
      return true;
    }).sort((a, b) => ((catOrder.get(a.category_id) ?? 999) - (catOrder.get(b.category_id) ?? 999)) || a.id.localeCompare(b.id));
  }

  function updateCards(itemId) {
    const item = state.items.find(i => i.id === itemId);
    if (!item) return;
    document.querySelectorAll(`[data-card="${CSS.escape(itemId)}"]`).forEach(el => {
      const isFeatRail = Boolean(el.closest('#bestsellersRail'));
      const tmp = document.createElement('div');
      tmp.innerHTML = buildItemCard(item, isFeatRail).trim();
      el.replaceWith(tmp.firstElementChild);
    });
  }

  function appendBatch() {
    const grid = document.getElementById('foodGrid');
    const chunk = state.filtered.slice(state.rendered, state.rendered + BATCH_SIZE);
    if (!chunk.length) return;
    grid.insertAdjacentHTML('beforeend', chunk.map(i => buildItemCard(i, false)).join(''));
    state.rendered += chunk.length;
  }

  function renderFoodGrid() {
    state.filtered = getFiltered();
    state.rendered = 0;
    renderBanner();
    const grid = document.getElementById('foodGrid');
    if (!state.filtered.length) {
      grid.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--muted);">مفيش أصناف مطابقة للبحث</div>';
      return;
    }
    grid.innerHTML = '';
    appendBatch();
  }

  function modifyCart(item, variant, delta) {
    const idx = state.cart.findIndex(c => c.id === item.id && (c.variant || '') === (variant || ''));
    if (idx === -1 && delta > 0) {
      state.cart.push({ id: item.id, name: item.name, brand: item.brand, price: Number(item.price), variant: variant || '', qty: delta });
      showToast(`اتضاف للسلة: ${item.name}`);
    } else if (idx !== -1) {
      state.cart[idx].qty = Math.min(99, state.cart[idx].qty + delta);
      if (state.cart[idx].qty <= 0) state.cart.splice(idx, 1);
    }
    saveJson(CART_KEY, state.cart);
    updateCartUI();
    updateCards(item.id);
  }

  function updateCartUI() {
    const totalQty = state.cart.reduce((s, c) => s + c.qty, 0);
    const totalPrice = state.cart.reduce((s, c) => s + c.price * c.qty, 0);
    document.getElementById('cartBar').classList.toggle('has-items', totalQty > 0);
    document.body.classList.toggle('has-cart', totalQty > 0);
    document.getElementById('cartCountText').textContent = `${totalQty} صنف في السلة`;
    document.getElementById('cartTotalText').textContent = `الإجمالي ${totalPrice} ج.م`;
    document.getElementById('openCartBtn').textContent = `عرض السلة · ${totalQty}`;
    document.getElementById('drawerTotal').textContent = `${totalPrice} ج.م`;
    renderCartLines();
  }

  function renderCartLines() {
    const wrap = document.getElementById('cartLines');
    if (!state.cart.length) {
      wrap.innerHTML = '<p style="text-align:center;padding:30px;color:var(--muted);">السلة فاضية</p>';
      return;
    }
    wrap.innerHTML = state.cart.map((c, idx) => `
      <div class="cartline">
        <div>
          <div class="cartline-title">${escapeHtml(c.name)} ${c.variant ? `<span style="color:var(--brand)">(${escapeHtml(c.variant)})</span>` : ''}</div>
          <div class="cartline-sub">${c.price} ج × ${c.qty} = ${c.price * c.qty} ج.م</div>
        </div>
        <div class="qty-box">
          <button data-cidx="${idx}" data-delta="1">+</button>
          <strong>${c.qty}</strong>
          <button data-cidx="${idx}" data-delta="-1">−</button>
        </div>
        <button class="del-link" data-cdel="${idx}">حذف</button>
      </div>
    `).join('');
  }

  async function logOrder(payload) {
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
          body: JSON.stringify(payload)
        });
      } catch {}
    }
    const orders = loadJson(LOCAL_ORDERS_KEY, []);
    orders.unshift({ ...payload, created_at: new Date().toISOString() });
    saveJson(LOCAL_ORDERS_KEY, orders.slice(0, 50));
  }

  function handleCardInteraction(container) {
    container.addEventListener('change', e => {
      const sel = e.target.closest('[data-vsel]');
      if (sel) {
        state.selectedVariants[sel.dataset.vsel] = sel.value;
        updateCards(sel.dataset.vsel);
      }
    });
    container.addEventListener('click', e => {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      const item = state.items.find(i => i.id === btn.dataset.item);
      if (!item) return;
      const variant = getSelectedVariant(item);
      modifyCart(item, variant, btn.dataset.act === 'inc' ? 1 : -1);
    });
  }

  function renderAll() {
    applyStoreInfo();
    renderHomeCats();
    renderBestsellers();
    if (state.screen === 'menu') {
      renderSidebar();
      renderBrands();
      renderFoodGrid();
    }
    updateCartUI();
  }

  function initEvents() {
    // Safe DOM-based image error fallback (zero inline HTML quoting risk!)
    document.addEventListener('error', e => {
      const img = e.target;
      if (img && img.tagName === 'IMG' && img.dataset.fbBrand) {
        const ph = document.createElement('div');
        ph.className = 'item-placeholder';
        const ico = document.createElement('span');
        ico.className = 'ph-ico';
        ico.textContent = img.dataset.fbIcon || '📦';
        const br = document.createElement('span');
        br.className = 'ph-brand';
        br.textContent = img.dataset.fbBrand;
        ph.append(ico, br);
        img.replaceWith(ph);
      }
    }, true);

    // Restore saved customer name/notes
    const savedCust = loadJson(CUSTOMER_KEY, {});
    if (savedCust.name) document.getElementById('customerName').value = savedCust.name;
    if (savedCust.notes) document.getElementById('customerNotes').value = savedCust.notes;

    window.addEventListener('popstate', applyRouteFromHash);

    document.getElementById('brandHomeBtn').addEventListener('click', () => openHomeScreen(true));
    document.getElementById('backHomeBtn').addEventListener('click', () => openHomeScreen(true));
    document.getElementById('viewAllCatsBtn').addEventListener('click', () => openMenuScreen('all', '', true));

    // Reorder Last Order button
    document.getElementById('reorderBtn').addEventListener('click', () => {
      const last = loadJson(LAST_ORDER_KEY, []);
      if (!last.length) return;
      state.cart = last.map(c => ({ ...c }));
      reconcileCartWithMenu();
      saveJson(CART_KEY, state.cart);
      updateCartUI();
      openCartDrawer(true);
      showToast('تم تحميل آخر طلب لك بالأسعار الحالية!');
    });

    // Home Search jumps directly to catalog search
    const homeSearch = document.getElementById('homeSearchInput');
    let hTm = null;
    homeSearch.addEventListener('input', () => {
      const val = homeSearch.value.trim();
      clearTimeout(hTm);
      if (val.length >= 2) {
        hTm = setTimeout(() => {
          openMenuScreen('all', val, true);
          document.getElementById('searchInput').focus();
        }, 220);
      }
    });
    homeSearch.addEventListener('keydown', e => {
      if (e.key === 'Enter' && homeSearch.value.trim()) {
        openMenuScreen('all', homeSearch.value.trim(), true);
      }
    });

    document.getElementById('homeCatsGrid').addEventListener('click', e => {
      const btn = e.target.closest('[data-open-cat]');
      if (btn) openMenuScreen(btn.dataset.openCat, '', true);
    });

    // Clicking a category in sidebar clears active search so customer is never trapped!
    document.getElementById('sideList').addEventListener('click', e => {
      const btn = e.target.closest('[data-side-cat]');
      if (!btn) return;
      state.activeCat = btn.dataset.sideCat;
      state.activeBrand = 'all';
      state.search = '';
      document.getElementById('searchInput').value = '';
      document.getElementById('clearSearch').classList.remove('visible');
      pushHash(`#cat=${encodeURIComponent(state.activeCat)}`);
      renderSidebar();
      renderBrands();
      renderFoodGrid();
    });

    document.getElementById('brandPills').addEventListener('click', e => {
      const btn = e.target.closest('[data-brand]');
      if (!btn) return;
      state.activeBrand = btn.dataset.brand;
      renderBrands();
      renderFoodGrid();
    });

    document.getElementById('availOnlyBtn').addEventListener('click', e => {
      state.availOnly = !state.availOnly;
      e.currentTarget.classList.toggle('active', state.availOnly);
      renderFoodGrid();
    });

    const sInp = document.getElementById('searchInput');
    const sClr = document.getElementById('clearSearch');
    let tm = null;
    sInp.addEventListener('input', () => {
      sClr.classList.toggle('visible', Boolean(sInp.value));
      clearTimeout(tm);
      tm = setTimeout(() => {
        state.search = sInp.value;
        renderBrands();
        renderFoodGrid();
      }, 120);
    });
    sClr.addEventListener('click', () => {
      state.search = ''; sInp.value = ''; sClr.classList.remove('visible');
      renderBrands(); renderFoodGrid();
    });

    handleCardInteraction(document.getElementById('foodGrid'));
    handleCardInteraction(document.getElementById('bestsellersRail'));

    const sentinel = document.getElementById('loadMoreSentinel');
    if (sentinel && 'IntersectionObserver' in window) {
      new IntersectionObserver(entries => {
        if (entries[0].isIntersecting && state.rendered < state.filtered.length) appendBatch();
      }, { rootMargin: '500px 0px' }).observe(sentinel);
    }

    const overlay = document.getElementById('cartOverlay');
    document.getElementById('openCartBtn').addEventListener('click', () => openCartDrawer(true));
    document.getElementById('closeCartBtn').addEventListener('click', () => closeCartDrawer(true));
    overlay.addEventListener('click', e => { if (e.target === overlay) closeCartDrawer(true); });
    document.getElementById('clearCartBtn').addEventListener('click', () => {
      const ids = state.cart.map(c => c.id);
      state.cart = []; saveJson(CART_KEY, []); updateCartUI(); ids.forEach(updateCards);
    });
    document.getElementById('cartLines').addEventListener('click', e => {
      const qBtn = e.target.closest('[data-cidx]');
      if (qBtn) {
        const idx = Number(qBtn.dataset.cidx);
        const id = state.cart[idx].id;
        state.cart[idx].qty = Math.min(99, state.cart[idx].qty + Number(qBtn.dataset.delta));
        if (state.cart[idx].qty <= 0) state.cart.splice(idx, 1);
        saveJson(CART_KEY, state.cart); updateCartUI(); updateCards(id);
        return;
      }
      const dBtn = e.target.closest('[data-cdel]');
      if (dBtn) {
        const idx = Number(dBtn.dataset.cdel);
        const id = state.cart[idx].id;
        state.cart.splice(idx, 1);
        saveJson(CART_KEY, state.cart); updateCartUI(); updateCards(id);
      }
    });

    document.getElementById('sendWaBtn').addEventListener('click', async () => {
      if (!state.cart.length) return;
      const targets = getWaTargets();
      const target = formatWaDigits(document.getElementById('waTargetSelect').value || (targets[0] && targets[0].number) || '201200478606');
      const name = document.getElementById('customerName').value.trim().slice(0, 120);
      const notes = document.getElementById('customerNotes').value.trim().slice(0, 300);
      const total = state.cart.reduce((s, c) => s + c.price * c.qty, 0);
      const dt = state.store.price_list_date || '2026-04-01';
      const src = new URLSearchParams(window.location.search).get('src') || 'web';

      // Save customer info & last order for 1-click reorder next time
      saveJson(CUSTOMER_KEY, { name, notes });
      saveJson(LAST_ORDER_KEY, state.cart);

      const lines = [
        `🛒 *طلب مبدئي — ${state.store.name || 'الأمير للتجارة والتوزيع'}*`,
        name ? `👤 الاسم: ${name}` : null,
        '━━━━━━━━━━━━━━',
        ...state.cart.map((c, i) => `${i + 1}. ${c.name}${c.variant ? ` (${c.variant})` : ''} × ${c.qty} = ${c.price * c.qty} ج.م`),
        '━━━━━━━━━━━━━━',
        `💰 *الإجمالي التقديري: ${total} ج.م*`,
        notes ? `📝 ملاحظات: ${notes}` : null,
        `_الأسعار قابلة للتغيير • آخر تحديث: ${dt}_`
      ].filter(Boolean);

      const url = `https://wa.me/${target}?text=${encodeURIComponent(lines.join('\n'))}`;
      await Promise.race([
        logOrder({
          customer_name: name || null,
          notes: notes || null,
          whatsapp_target: target,
          source: src,
          items: state.cart,
          total_price: total
        }).catch(() => {}),
        new Promise(r => setTimeout(r, 1500))
      ]);
      window.location.href = url;
    });
  }

  initEvents();
  loadData();
})();
