const firebaseConfig = {
    apiKey: "AIzaSyCqNlKNZAqp2R7EFYin95UY67xp3WikVvA",
    authDomain: "azenia-stok-d5896.firebaseapp.com",
    projectId: "azenia-stok-d5896",
    storageBucket: "azenia-stok-d5896.firebasestorage.app",
    messagingSenderId: "200511374655",
    appId: "1:200511374655:web:947f20ca18e9aef4003f8a"
};

if (!firebase.apps.length) firebase.initializeApp(firebaseConfig);
const db = firebase.firestore();
const secondaryApp = firebase.apps.find(a => a.name === "SecondaryApp") || firebase.initializeApp(firebaseConfig, "SecondaryApp");

const IMGBB_API_KEY = "1253e9e957c643387706e78783b80d42";
let currentUploadedImages = [];
let pendingDeleteMap = {}; // görsel URL -> ImgBB silme bağlantısı
let catalog = [], orders = [], materials = [], consumables = [], customers = [];
let settings = { hourlyRate: 5 };
let tempReqMaterials = [], tempReqConsumables = [];
let isAdmin = false;
let currentOrderSubTab = "active"; // 'active' veya 'completed'

function firebaseLogin() {
    const u = document.getElementById("loginUser").value.trim().toLowerCase();
    const p = document.getElementById("loginPass").value;
    const err = document.getElementById("loginError");
    if (!u || !p) return;

    firebase.auth().signInWithEmailAndPassword(u + "@azeniastore.com", p)
        .then(() => {
            sessionStorage.setItem("azenia_logged_user", u);
            document.getElementById("adminLoginScreen").style.display = "none";
            yetkileriUygula(u);
        })
        .catch(() => {
            err.classList.remove("hidden");
            err.style.display = "block";
            setTimeout(() => { err.style.display = "none"; }, 3000);
        });
}

function firebaseLogout() {
    firebase.auth().signOut().then(() => {
        sessionStorage.removeItem("azenia_logged_user");
        isAdmin = false;
        document.getElementById("loginPass").value = "";
        document.getElementById("adminLoginScreen").style.display = "flex";
        document.querySelectorAll('.admin-only').forEach(el => el.classList.add('hidden'));
    });
}

function yetkileriUygula(username) {
    isAdmin = username.includes("admin");
    document.querySelectorAll('.admin-only').forEach(el => {
        if (!isAdmin) el.classList.add('hidden');
        else el.classList.remove('hidden');
    });
    updateDashboardStats();
}

function showToast(msg, type = "info") {
    const c = document.getElementById("toastContainer");
    if (!c) return;
    const t = document.createElement("div");
    const col = type === "error" ? "bg-rose-600 border-rose-400" : type === "warning" ? "bg-amber-500 border-amber-300 text-slate-950" : "bg-indigo-600 border-indigo-400";
    t.className = `pointer-events-auto px-4 py-3 rounded-xl border shadow-xl text-white text-xs font-bold flex items-center gap-2 ${col}`;
    t.innerHTML = `<i class="fa-solid ${type === 'error' ? 'fa-circle-exclamation' : 'fa-circle-check'}"></i><span>${msg}</span>`;
    c.appendChild(t);
    setTimeout(() => t.remove(), 3200);
}

async function createStaffUser() {
    const u = document.getElementById('newStaffUser').value.trim().toLowerCase();
    const p = document.getElementById('newStaffPass').value;
    if (!u || p.length < 6) return showToast("Kullanıcı adı ve en az 6 haneli şifre girin!", "error");
    try {
        await secondaryApp.auth().createUserWithEmailAndPassword(u + "@azeniastore.com", p);
        await secondaryApp.auth().signOut();
        showToast(`Kullanıcı (${u}) oluşturuldu!`);
        document.getElementById('newStaffUser').value = '';
        document.getElementById('newStaffPass').value = '';
    } catch (e) {
        showToast("Oluşturulamadı! İsim kullanımda veya şifre geçersiz.", "error");
    }
}

// ÇOKLU FOTOĞRAF YÜKLEME VE TAM EKRAN BÜYÜTME
// Yüklemeden önce fotoğrafı küçültüp sıkıştırır (hedef: 100 KB altı)
async function compressImage(file, maxSide = 1200, targetBytes = 100 * 1024) {
    if (!file.type.startsWith('image/') || file.type === 'image/gif') return file;
    let img;
    try {
        img = await createImageBitmap(file);
    } catch (e) {
        return file;
    }
    if (file.size <= targetBytes && Math.max(img.width, img.height) <= maxSide) return file;

    const outName = file.name.replace(/\.[^.]+$/, '') + '.jpg';
    let side = maxSide;
    let last = null;
    for (let attempt = 0; attempt < 4; attempt++) {
        const scale = Math.min(1, side / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        for (let q = 0.85; q >= 0.5; q -= 0.1) {
            const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', q));
            if (!blob) continue;
            last = blob;
            if (blob.size <= targetBytes) return new File([blob], outName, { type: 'image/jpeg' });
        }
        side = Math.round(side * 0.8);
    }
    return last ? new File([last], outName, { type: 'image/jpeg' }) : file;
}

async function handleImageUpload(event) {
    const files = event.target.files;
    if (!files || !files.length) return;
    const container = document.getElementById('imgPreviewContainer');
    showToast("Görseller yükleniyor...", "info");

    for (let i = 0; i < files.length; i++) {
        const fd = new FormData();
        fd.append("image", await compressImage(files[i]));
        const tempDiv = document.createElement('div');
        tempDiv.className = "w-16 h-16 rounded-xl bg-slate-900 border border-slate-700 flex items-center justify-center relative";
        tempDiv.innerHTML = '<i class="fa-solid fa-spinner fa-spin text-indigo-400"></i>';
        container.appendChild(tempDiv);

        try {
            const res = await fetch(`https://api.imgbb.com/1/upload?key=${IMGBB_API_KEY}`, { method: "POST", body: fd });
            const data = await res.json();
            if (data && data.success) {
                const url = data.data.url;
                currentUploadedImages.push(url);
                pendingDeleteMap[url] = data.data.delete_url || "";
                tempDiv.innerHTML = `<img src="${url}" class="w-full h-full object-cover rounded-xl"><button type="button" onclick="removeUploadedImage('${url}', this)" class="absolute -top-1.5 -right-1.5 w-5 h-5 bg-rose-600 text-white rounded-full text-[10px] flex items-center justify-center"><i class="fa-solid fa-xmark"></i></button>`;
            } else tempDiv.remove();
        } catch (e) { tempDiv.remove(); }
    }
    showToast("Görseller yüklendi!");
}

function removeUploadedImage(url, btn) {
    currentUploadedImages = currentUploadedImages.filter(i => i !== url);
    deleteRemoteImage(pendingDeleteMap[url]);
    delete pendingDeleteMap[url];
    btn.parentElement.remove();
}

function openLightbox(src) {
    if (!src) return;
    document.getElementById('lightboxImg').src = src;
    document.getElementById('lightboxModal').classList.remove('hidden');
}

function closeLightbox() {
    document.getElementById('lightboxModal').classList.add('hidden');
}

// VİTRİN SENKRONU: müşteri vitrini yalnızca güvenli alanları içeren ayrı koleksiyondan okur
const VITRIN_COL = 'guven3d_vitrin';

const NEW_PRODUCT_DAYS = 7;

function isNewProduct(p) {
    return !!p.dateAdded && (Date.now() - new Date(p.dateAdded).getTime()) < NEW_PRODUCT_DAYS * 86400000;
}

function sortProducts(list) {
    const mode = document.getElementById('vitrinSort')?.value || 'new';
    const t = p => p.dateAdded ? new Date(p.dateAdded).getTime() : 0;
    const cmp = {
        new: (a, b) => t(b) - t(a),
        old: (a, b) => t(a) - t(b),
        name: (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'tr'),
        priceAsc: (a, b) => Number(a.sellPrice || 0) - Number(b.sellPrice || 0),
        priceDesc: (a, b) => Number(b.sellPrice || 0) - Number(a.sellPrice || 0)
    }[mode] || ((a, b) => t(b) - t(a));
    list.sort(cmp);
}

function sortMaterials(list) {
    const mode = document.getElementById('filterMatSort')?.value || 'new';
    const t = m => m.dateAdded ? new Date(m.dateAdded).getTime() : 0;
    const cmp = {
        new: (a, b) => t(b) - t(a),
        old: (a, b) => t(a) - t(b),
        name: (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'tr'),
        stock: (a, b) => Number(a.stock || 0) - Number(b.stock || 0)
    }[mode] || ((a, b) => t(b) - t(a));
    list.sort(cmp);
}

function visibleImagesOf(p) {
    const hidden = Array.isArray(p.hiddenImages) ? p.hiddenImages : [];
    return (Array.isArray(p.images) ? p.images : []).filter(u => !hidden.includes(u));
}

function vitrinPayload(p) {
    return {
        name: p.name || '',
        family: p.family || p.name || '',
        dateAdded: p.dateAdded || '',
        color: p.color || '',
        description: p.description || '',
        tags: p.tags || '',
        category: p.category || '',
        sellPrice: Number(p.sellPrice) || 0,
        packSize: Number(p.packSize) || 1,
        packOptions: packOptionsOf(p).map(o => ({ size: Number(o.size) || 1, price: Number(o.price) || 0, dolapPrice: Number(o.dolapPrice) || 0 })),
        dolapPrice: Number(p.dolapPrice) || 0,
        stockCount: Number(p.stockCount) || 0,
        images: visibleImagesOf(p),
        image: visibleImagesOf(p)[0] || ''
    };
}

// Yardımcı parçalar (vida, mıknatıs vb.) satılmaz, müşteri vitrinine gönderilmez
const INTERNAL_CATEGORY = 'Aparat/Yedek Parça';

function vitrinYaz(p) {
    if (p.category === INTERNAL_CATEGORY) return vitrinSil(p.id);
    return db.collection(VITRIN_COL).doc(p.id).set(vitrinPayload(p)).catch(e => console.error('Vitrin yazılamadı:', e));
}

function vitrinSil(id) {
    return db.collection(VITRIN_COL).doc(id).delete().catch(() => {});
}

// VERİTABANI BAĞLANTISI
function initApp() {


    firebase.auth().onAuthStateChanged(user => {
        if (user) {
            let vitrinSynced = false;
            db.collection('guven3d_urunler').onSnapshot(snap => {
                catalog = [];
                snap.forEach(d => catalog.push({ id: d.id, ...d.data() }));
                renderVitrin();
                updateDashboardStats();

                if (pendingEditId && catalog.some(x => x.id === pendingEditId)) {
                    const pid = pendingEditId;
                    pendingEditId = null;
                    openEditProduct(pid);
                }
                if (!vitrinSynced) {
                    catalog.forEach(p => vitrinYaz(p));
                    vitrinSynced = true;
                } else {
                    snap.docChanges().forEach(ch => {
                        if (ch.type === 'removed') vitrinSil(ch.doc.id);
                        else vitrinYaz({ id: ch.doc.id, ...ch.doc.data() });
                    });
                }
            });
            db.collection('siparis_talepleri').where('status', '==', 'Yeni').onSnapshot(snap => {
                talepler = [];
                snap.forEach(d => talepler.push({ id: d.id, ...d.data() }));
                renderTalepler();
            });
            db.collection('guven3d_ayarlar').doc('genel').onSnapshot(d => {
                whatsappAktif = !!(d.exists && d.data().whatsappBildirim);
                dolapCommissionRate = Number(d.exists && d.data().dolapKomisyon != null ? d.data().dolapKomisyon : 15);
                dolapKargoRate = Number(d.exists && d.data().dolapKargo != null ? d.data().dolapKargo : 0);
                dolapKoliRate = Number(d.exists && d.data().dolapKoli != null ? d.data().dolapKoli : 0);
                vitrinFiyatModu = (d.exists && d.data().vitrinFiyatModu) || 'dukkan';
                const kg = document.getElementById('dolapKargo'); if (kg && document.activeElement !== kg) kg.value = dolapKargoRate;
                const kl = document.getElementById('dolapKoli'); if (kl && document.activeElement !== kl) kl.value = dolapKoliRate;
                const fm = document.getElementById('vitrinFiyatModu'); if (fm) fm.value = vitrinFiyatModu;
                renderVitrin();
                const dc = document.getElementById('dolapCommission');
                if (dc && document.activeElement !== dc) dc.value = dolapCommissionRate;
                const t = document.getElementById('whatsappToggle');
                if (t) t.checked = whatsappAktif;
            });
            db.collection('guven3d_stok_hareket').orderBy('date', 'desc').limit(500).onSnapshot(snap => {
                stockLogs = [];
                snap.forEach(d => stockLogs.push({ id: d.id, ...d.data() }));
                renderMaterials();
            });
            db.collection('guven3d_fire').orderBy('date', 'desc').onSnapshot(snap => {
                fires = [];
                snap.forEach(d => fires.push({ id: d.id, ...d.data() }));
                renderFires();
                updateDashboardStats();
            });
            db.collection('guven3d_siparisler').orderBy('date', 'desc').onSnapshot(snap => {
                orders = [];
                snap.forEach(d => orders.push({ id: d.id, ...d.data() }));
                renderOrders();
                renderCustomers();
                updateDashboardStats();
            });
            db.collection('guven3d_filamentler').onSnapshot(snap => {
                materials = [];
                snap.forEach(d => materials.push({ id: d.id, ...d.data() }));
                if (!tempReqMaterials.length && materials.length) tempReqMaterials = [{ id: materials[0].id, weight: 20 }];
                renderMaterials();
                renderReqMaterialRows();
                updateDashboardStats();
            });
            db.collection('guven3d_sarf').onSnapshot(snap => {
                consumables = [];
                snap.forEach(d => consumables.push({ id: d.id, ...d.data() }));
                renderConsumables();
                updateDashboardStats();
                renderReqConsumablesRows();
            });
            db.collection('guven3d_musteriler').onSnapshot(snap => {
                customers = [];
                snap.forEach(d => customers.push({ id: d.id, ...d.data() }));
                renderCustomers();
                populateOrderFormSelects();
            });
        }
    });

    const txt = document.getElementById("cloudStatusText");
    if (txt) txt.innerHTML = '<span class="w-2 h-2 rounded-full bg-emerald-400 inline-block"></span><span class="text-emerald-400">Sistem %100 Buluta Bağlı</span>';
}

function navSwitch(tabId) {
    document.querySelectorAll('.tab-section').forEach(s => s.classList.add('hidden'));
    document.getElementById(tabId)?.classList.remove('hidden');
    document.querySelectorAll('.nav-btn').forEach(b => {
        if (b.getAttribute('data-tab') === tabId) { b.classList.add('active'); b.classList.remove('text-slate-300'); }
        else { b.classList.remove('active'); b.classList.add('text-slate-300'); }
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

// REÇETE & MALİYET
function renderReqMaterialRows() {
    const c = document.getElementById('reqMaterialsList');
    if (!c) return;
    c.innerHTML = tempReqMaterials.map((r, i) => {
        const m = materials.find(x => x.id === r.id);
        return `
        <div class="flex items-center gap-2">
            <input readonly onclick="openPicker('mat', this)" data-row="${i}" value="${m ? esc(m.name) : ''}" placeholder="Filament seç..." class="min-w-0 flex-1 bg-slate-950 border border-slate-700 rounded-xl px-2 py-2 text-xs text-white">
            <input type="number" class="w-20 shrink-0 bg-slate-950 border border-slate-700 rounded-xl px-2 py-2 text-xs text-white" value="${r.weight}" oninput="tempReqMaterials[${i}].weight=parseFloat(this.value)||0; calculateCurrentRecipeCost()">
            <button type="button" onclick="tempReqMaterials.splice(${i},1); renderReqMaterialRows()" class="shrink-0 bg-rose-600/20 text-rose-300 px-2.5 py-2 rounded-xl text-xs"><i class="fa-solid fa-trash"></i></button>
        </div>`;
    }).join('');
    calculateCurrentRecipeCost();
}

function renderReqConsumablesRows() {
    const c = document.getElementById('reqConsumablesList');
    if (!c) return;
    c.innerHTML = tempReqConsumables.map((r, i) => {
        const m = consumables.find(x => x.id === r.id);
        return `
        <div class="flex items-center gap-2">
            <input readonly onclick="openPicker('con', this)" data-row="${i}" value="${m ? esc(m.name) : ''}" placeholder="Malzeme seç..." class="min-w-0 flex-1 bg-slate-950 border border-slate-700 rounded-xl px-2 py-2 text-xs text-white">
            <input type="number" class="w-20 shrink-0 bg-slate-950 border border-slate-700 rounded-xl px-2 py-2 text-xs text-white" value="${r.qty}" oninput="tempReqConsumables[${i}].qty=parseFloat(this.value)||0; calculateCurrentRecipeCost()">
            <button type="button" onclick="tempReqConsumables.splice(${i},1); renderReqConsumablesRows()" class="shrink-0 bg-rose-600/20 text-rose-300 px-2.5 py-2 rounded-xl text-xs"><i class="fa-solid fa-trash"></i></button>
        </div>`;
    }).join('');
    calculateCurrentRecipeCost();
}

function unitCostFor(reqMats, reqCons, time, batch, pack = 1) {
    let cost = 0;
    (reqMats || []).forEach(r => { const m = materials.find(x => x.id === r.id); if (m) cost += (Number(r.weight) || 0) * (Number(m.price) / 1000); });
    (reqCons || []).forEach(r => { const c = consumables.find(x => x.id === r.id); if (c) cost += (Number(r.qty) || 0) * Number(c.unitPrice || 0); });
    cost += (Number(time) || 0) * settings.hourlyRate;
    return Number((cost / Math.max(1, Number(batch) || 1) * Math.max(1, Number(pack) || 1)).toFixed(4));
}

function packSzNow() {
    return Math.max(1, parseInt(document.getElementById('prodPackSize')?.value, 10) || 1);
}

function packOptionsOf(p) {
    return (Array.isArray(p.packOptions) && p.packOptions.length)
        ? p.packOptions
        : [{ size: Number(p.packSize) || 1, price: Number(p.sellPrice) || 0, dolapPrice: Number(p.dolapPrice) || 0 }];
}

function optionOf(p, size) {
    const list = packOptionsOf(p);
    return list.find(o => Number(o.size) === Number(size)) || list[0];
}

// Parça başına maliyet (eski ürünlerde costProfile paket çarpanlı tutulmuştu)
function pieceCostOf(p) {
    if (p.pieceCost != null) return Number(p.pieceCost);
    return Number(p.costProfile || 0) / Math.max(1, Number(p.packSize) || 1);
}

const extraPacks = { add: [], edit: [] };

function renderExtraPacks(kind) {
    const c = document.getElementById(kind === 'add' ? 'addExtraPacks' : 'editExtraPacks');
    if (!c) return;
    c.innerHTML = extraPacks[kind].map((r, i) => `
        <div class="grid grid-cols-[1fr_1fr_1fr_auto] gap-2 items-end">
            <div><label class="block text-[10px] font-bold text-slate-400 mb-1">Adet</label><input type="number" min="1" value="${r.size}" oninput="updateExtraPack('${kind}', ${i}, 'size', this.value)" class="w-full bg-slate-950 border border-slate-700 rounded-lg px-2 py-2 text-xs text-white"></div>
            <div><label class="block text-[10px] font-bold text-slate-400 mb-1">Dükkan ₺</label><input type="number" value="${r.price}" oninput="updateExtraPack('${kind}', ${i}, 'price', this.value)" class="w-full bg-slate-950 border border-slate-700 rounded-lg px-2 py-2 text-xs text-white"></div>
            <div><label class="block text-[10px] font-bold text-slate-400 mb-1">Dolap ₺</label><input type="number" value="${r.dolapPrice}" oninput="updateExtraPack('${kind}', ${i}, 'dolapPrice', this.value)" class="w-full bg-slate-950 border border-slate-700 rounded-lg px-2 py-2 text-xs text-white"></div>
            <button type="button" onclick="removeExtraPack('${kind}', ${i})" class="bg-rose-600/20 text-rose-300 px-2.5 py-2 rounded-lg text-xs"><i class="fa-solid fa-trash"></i></button>
        </div>`).join('');
}

function addExtraPack(kind) {
    extraPacks[kind].push({ size: 10, price: 0, dolapPrice: 0 });
    renderExtraPacks(kind);
}

function updateExtraPack(kind, i, field, v) {
    extraPacks[kind][i][field] = field === 'size' ? (parseInt(v, 10) || 1) : (parseFloat(v) || 0);
}

function removeExtraPack(kind, i) {
    extraPacks[kind].splice(i, 1);
    renderExtraPacks(kind);
}

// İlk paket (ana alanlar) + ek paketler, adede göre sıralı ve tekrarsız
function readPacks(kind, size1, price1, dolap1) {
    const first = { size: Math.max(1, parseInt(size1, 10) || 1), price: Number(price1) || 0, dolapPrice: Number(dolap1) || 0 };
    const rest = extraPacks[kind].map(r => ({ size: Math.max(1, parseInt(r.size, 10) || 1), price: Number(r.price) || 0, dolapPrice: Number(r.dolapPrice) || 0 }));
    const all = [first, ...rest];
    return all.filter((o, i) => all.findIndex(x => x.size === o.size) === i).sort((a, b) => a.size - b.size);
}

function populateNewOrderPack() {
    const sel = document.getElementById('newOrderPackSelect');
    const pSel = document.getElementById('newOrderProductSelect');
    if (!sel || !pSel) return;
    const p = catalog.find(x => x.id === pSel.value);
    if (!p) { sel.innerHTML = ''; return; }
    const keep = sel.value;
    sel.innerHTML = packOptionsOf(p).map(o => `<option value="${o.size}">${o.size === 1 ? 'Tek parça' : o.size + "'lu paket"} • ₺${Number(o.price).toFixed(0)}</option>`).join('');
    if (packOptionsOf(p).some(o => String(o.size) === keep)) sel.value = keep;
}

function calculateCurrentRecipeCost() {
    let cost = 0;
    tempReqMaterials.forEach(i => { const m = materials.find(x => x.id === i.id); if (m) cost += (Number(i.weight)||0) * (Number(m.price)/1000); });
    tempReqConsumables.forEach(i => { const c = consumables.find(x => x.id === i.id); if (c) cost += (Number(i.qty)||0) * Number(c.unitPrice||0); });
    const h = parseFloat(document.getElementById('prodPrintTime')?.value || 0);
    const m = parseFloat(document.getElementById('prodPrintTimeMin')?.value || 0);
    const batch = Math.max(1, parseInt(document.getElementById('prodBatchQty')?.value, 10) || 1);
    const total = (cost + ((h + (m / 60)) * settings.hourlyRate)) / batch;
    if (document.getElementById('calculatedCostDisplay')) document.getElementById('calculatedCostDisplay').textContent = `₺${total.toFixed(2)}`;
    return Number(total.toFixed(4));
}

async function saveCatalogProduct() {
    const name = document.getElementById('prodName').value.trim();
    const price = parseFloat(document.getElementById('prodFinalPrice').value);
    if (!name || isNaN(price)) return showToast("Ürün Adı ve Fiyat zorunludur!", "error");

    const h = parseFloat(document.getElementById('prodPrintTime').value) || 0;
    const m = parseFloat(document.getElementById('prodPrintTimeMin').value) || 0;
    const packs = readPacks('add', document.getElementById('prodPackSize').value, price, document.getElementById('prodDolapPrice').value);
    const primary = packs[0];
    const pieceCost = calculateCurrentRecipeCost();

    await db.collection('guven3d_urunler').add({
        name,
        family: document.getElementById('prodFamily')?.value.trim() || name,
        color: document.getElementById('prodColor')?.value.trim() || '',
        description: document.getElementById('prodDesc').value.trim(),
        tags: document.getElementById('prodTags').value.trim(),
        category: document.getElementById('prodCategory').value,
        stockCount: parseInt(document.getElementById('prodStockCount').value, 10) || 0,
        sellPrice: primary.price,
        dolapPrice: primary.dolapPrice,
        packSize: primary.size,
        packOptions: packs,
        time: h + (m / 60),
        batchQty: Math.max(1, parseInt(document.getElementById('prodBatchQty')?.value, 10) || 1),
        images: currentUploadedImages.length ? [...currentUploadedImages] : [],
        image: currentUploadedImages[0] || "",
        imageDeleteList: currentUploadedImages.filter(u => pendingDeleteMap[u]).map(u => ({ url: u, del: pendingDeleteMap[u] })),
        reqMaterials: tempReqMaterials.filter(i => i.id && Number(i.weight) > 0),
        reqConsumables: tempReqConsumables.filter(i => i.id && Number(i.qty) > 0),
        pieceCost,
        costProfile: Number((pieceCost * primary.size).toFixed(4)),
        modelLink: document.getElementById('prodModelLink')?.value.trim() || "",
        dateAdded: new Date().toISOString()
    });

    showToast("Ürün kaydedildi!");
    currentUploadedImages = [];
    pendingDeleteMap = {};
    document.getElementById('imgPreviewContainer').innerHTML = '';
    document.getElementById('prodName').value = '';
    document.getElementById('prodDesc').value = '';
    document.getElementById('prodFinalPrice').value = '';
    document.getElementById('prodDolapPrice').value = '';
    extraPacks.add = [];
    renderExtraPacks('add');
    navSwitch('tabVitrin');
}

// VİTRİN VE DETAY MODALI (ZOOM + VİTRİNDEN SİPARİŞ + ADMİN SATIŞ KARNESİ)
let vitrinGroupMode = true;
let adminSelectedVariant = {};

function toggleVitrinGroup() {
    vitrinGroupMode = !vitrinGroupMode;
    updateVitrinGroupBtn();
    renderVitrin();
}

function updateVitrinGroupBtn() {
    const b = document.getElementById('vitrinGroupBtn');
    if (b) b.innerHTML = vitrinGroupMode
        ? `<i class="fa-solid fa-layer-group"></i> Gruplu: Açık`
        : `<i class="fa-solid fa-list"></i> Gruplu: Kapalı`;
}

function pickAdminVariant(famEnc, id) {
    adminSelectedVariant[decodeURIComponent(famEnc)] = id;
    renderVitrin();
}

function renderGroupedCards(list) {
    const groups = {};
    list.forEach(p => { const key = p.family || p.name; (groups[key] = groups[key] || []).push(p); });
    return Object.keys(groups).map(fam => {
        const items = groups[fam];
        const sel = items.find(x => x.id === adminSelectedVariant[fam]) || items[0];
        adminSelectedVariant[fam] = sel.id;
        const cover = (sel.images && sel.images.length) ? sel.images[0] : (sel.image || null);
        const imgHtml = cover
            ? `<img src="${cover}" class="w-full h-full object-cover">`
            : `<div class="w-full h-full flex items-center justify-center text-slate-600"><i class="fa-solid fa-cube text-3xl"></i></div>`;
        const chips = items.length > 1
            ? `<div class="flex flex-wrap gap-1.5 justify-center px-2 pb-2">${items.map(x => `<button type="button" onclick="event.stopPropagation(); pickAdminVariant('${encodeURIComponent(fam)}', '${x.id}')" class="text-[10px] font-bold px-2 py-0.5 rounded-md border ${x.id === sel.id ? 'border-indigo-400 bg-indigo-500/30 text-white' : 'border-slate-700 text-slate-400'}">${esc(x.color || x.name)}${Number(x.stockCount) > 0 ? '' : ' ✕'}</button>`).join('')}</div>`
            : '';
        const inStock = Number(sel.stockCount) > 0;
        return `
            <div onclick="openProductModal('${sel.id}')" class="glass-card rounded-2xl overflow-hidden border border-slate-800 flex flex-col cursor-pointer hover:border-indigo-500/60 transition transform hover:-translate-y-1">
                <div class="relative h-44 sm:h-52 bg-slate-950 overflow-hidden">
                    ${imgHtml}
                    ${isNewProduct(sel) ? '<span class="absolute top-2 left-2 bg-indigo-500 text-white text-[10px] font-extrabold px-2 py-0.5 rounded-lg">YENİ</span>' : ''}
                    ${sel.images && sel.images.length > 1 ? `<span class="absolute bottom-2 right-2 bg-slate-900/80 px-2 py-0.5 rounded text-[10px] text-white"><i class="fa-regular fa-images"></i> ${sel.images.length}</span>` : ''}
                    <span class="absolute top-2 right-2 px-2 py-0.5 rounded-lg text-[10px] font-extrabold ${inStock ? 'bg-emerald-500/90 text-slate-950' : 'bg-rose-600/90 text-white'}">Stok: ${Number(sel.stockCount || 0)}</span>
                </div>
                <div class="p-3.5 text-center space-y-1">
                    <h3 class="text-sm font-extrabold text-white truncate">${esc(fam)}</h3>
                    ${chips}
                    <div class="text-[11px] font-bold">${priceLine(sel)}</div>
                </div>
            </div>`;
    }).join('');
}

function renderVitrin() {
    const grid = document.getElementById('vitrinGrid');
    if (!grid) return;
    if (document.getElementById('badgeCatalogCount')) document.getElementById('badgeCatalogCount').textContent = catalog.length;
    updateVitrinGroupBtn();

    const s = (document.getElementById('vitrinSearchInput')?.value || '').toLowerCase().trim();
    const cat = document.getElementById('vitrinCategoryFilter')?.value || 'Tümü';
    const filtered = catalog.filter(i => (cat === 'Tümü' || i.category === cat) && (!s || i.name.toLowerCase().includes(s) || (i.tags && i.tags.toLowerCase().includes(s))));

    sortProducts(filtered);
    populateOrderFormSelects();
    if (!filtered.length) { grid.innerHTML = `<div class="col-span-full text-center py-10 text-slate-400">Ürün bulunamadı.</div>`; return; }

    if (vitrinGroupMode) { grid.innerHTML = renderGroupedCards(filtered); return; }
    grid.innerHTML = filtered.map(p => {
        const cover = (p.images && p.images.length) ? p.images[0] : (p.image || null);
        const imgHtml = cover ? `<img src="${cover}" class="w-full h-full object-cover">` : `<div class="w-full h-full flex items-center justify-center text-slate-600"><i class="fa-solid fa-cube text-3xl"></i></div>`;
        return `
            <div onclick="openProductModal('${p.id}')" class="glass-card rounded-2xl overflow-hidden border border-slate-800 flex flex-col cursor-pointer hover:border-indigo-500/60 transition transform hover:-translate-y-1">
                <div class="relative h-44 sm:h-52 bg-slate-950 overflow-hidden">
                    ${imgHtml}
                    ${isNewProduct(p) ? '<span class="absolute top-2 left-2 bg-indigo-500 text-white text-[10px] font-extrabold px-2 py-0.5 rounded-lg">YENİ</span>' : ''}
                    ${p.images && p.images.length > 1 ? `<span class="absolute bottom-2 right-2 bg-slate-900/80 px-2 py-0.5 rounded text-[10px] text-white"><i class="fa-regular fa-images"></i> ${p.images.length}</span>` : ''}
                    <span class="absolute top-2 right-2 px-2 py-0.5 rounded-lg text-[10px] font-extrabold ${Number(p.stockCount) > 0 ? 'bg-emerald-500/90 text-slate-950' : 'bg-rose-600/90 text-white'}">Stok: ${Number(p.stockCount || 0)}</span>
                </div>
                <div class="p-3.5 text-center">
                    <h3 class="text-sm font-extrabold text-white truncate">${p.name}</h3>
                    <div class="text-[11px] font-bold mt-1">${priceLine(p)}</div>
                </div>
            </div>`;
    }).join('');
}

function openProductModal(id) {
    const p = catalog.find(x => x.id === id);
    if (!p) return;
    const modal = document.getElementById('productModal');
    const content = document.getElementById('modalContent');

    const images = (p.images && p.images.length) ? p.images : (p.image ? [p.image] : []);
    let galleryHtml = `<div class="h-64 bg-slate-950 flex items-center justify-center text-slate-600"><i class="fa-solid fa-image text-5xl"></i></div>`;

    if (images.length) {
        const thumbs = images.length > 1 ? `<div class="flex gap-2 p-2.5 bg-slate-950 overflow-x-auto border-t border-slate-800">${images.map(img => `<img src="${img}" onclick="document.getElementById('modalMainImg').src='${img}'" class="w-16 h-16 object-cover rounded-lg cursor-pointer border-2 border-slate-700 hover:border-indigo-500 transition flex-shrink-0">`).join('')}</div>` : '';
        galleryHtml = `
            <div class="h-72 sm:h-80 bg-slate-950 relative group cursor-zoom-in" onclick="openLightbox(document.getElementById('modalMainImg').src)">
                <img id="modalMainImg" src="${images[0]}" class="w-full h-full object-contain">
                <div class="absolute bottom-3 left-3 bg-slate-900/80 text-white text-[11px] font-bold px-2.5 py-1 rounded-lg flex items-center gap-1.5 pointer-events-none"><i class="fa-solid fa-magnifying-glass-plus text-indigo-400"></i> Tam Ekran Büyüt</div>
            </div>${thumbs}`;
    }

    // Vitrinden Direkt Sipariş Oluşturma Kutusu
    const custOptions = `<option value="">Elden / Müşteri Seçin</option>` + customers.map(c => `<option value="${c.id}">${c.name}</option>`).join('');
    const orderBoxHtml = `
        <div class="mt-4 p-3.5 bg-slate-950/90 border border-emerald-500/30 rounded-xl space-y-2.5">
            <div class="text-xs font-bold text-emerald-400 flex items-center gap-1.5"><i class="fa-solid fa-cart-plus"></i> Vitrinden Hızlı Sipariş Oluştur</div>
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <select id="modalOrderCustomer" class="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-white">${custOptions}</select>
                <select id="modalOrderPack" onchange="syncOrderPrice('${p.id}')" class="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-white">${packOptionsOf(p).map(o => `<option value="${o.size}">${o.size === 1 ? 'Tek parça' : o.size + "'lu paket"}</option>`).join('')}</select>
                <select id="modalOrderPlatform" onchange="syncOrderPrice('${p.id}')" class="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-white"><option>Elden</option><option>Dolap</option><option>N11</option><option>Shopier</option><option>Instagram</option></select>
                <input type="number" id="modalOrderPrice" value="${p.sellPrice}" class="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-white font-bold">
            </div>
            <button onclick="orderFromModal('${p.id}')" class="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-xs py-2.5 rounded-xl transition"><i class="fa-solid fa-check"></i> Siparişi Ver (Siparişler Ekranına Gönder)</button>
        </div>`;

    // Admin Özel Kontroller & Açılır/Kapanır Ürün Satış Karnesi
    let adminHtml = '';
    if (isAdmin) {
        const profit = Number(p.sellPrice || 0) - Number(p.costProfile || 0);
        const reqMats = (p.reqMaterials || []).map(rm => { const m = materials.find(x => x.id === rm.id); return `<span class="bg-slate-900 px-2 py-1 rounded text-[11px] text-slate-300 border border-slate-700">${m ? m.name : 'Filament'}: <strong class="text-amber-400">${rm.weight}g</strong></span>`; }).join('');
        const reqCons = (p.reqConsumables || []).map(rc => { const c = consumables.find(x => x.id === rc.id); return `<span class="bg-sky-950 px-2 py-1 rounded text-[11px] text-sky-300 border border-sky-800">${c ? c.name : 'Malzeme'}: <strong class="text-white">${rc.qty}x</strong></span>`; }).join('');

        // Bu ürüne ait geçmiş satışları filtrele
        const prodOrders = orders.filter(o => o.productId === p.id || o.productName === p.name);
        const totalSold = prodOrders.length;
        const totalRev = prodOrders.reduce((a, b) => a + Number(b.sellPrice || 0), 0);
        const lastSale = prodOrders.length > 0 ? prodOrders[0] : null;
        const lastCust = lastSale ? (customers.find(c => c.id === lastSale.customerId)?.name || lastSale.customerName || "Elden / Kayıtsız") : "-";

        const salesRows = prodOrders.length > 0 ? prodOrders.map(o => {
            const cName = customers.find(c => c.id === o.customerId)?.name || o.customerName || "Elden / Kayıtsız";
            return `<div class="flex justify-between items-center py-1.5 border-b border-slate-800/80 text-[11px]">
                <div><span class="font-bold text-white">${cName}</span> <span class="text-slate-400">(${o.platform})</span></div>
                <div class="flex items-center gap-3"><span class="text-slate-400">${o.dateDisplay || ''}</span><span class="font-bold text-emerald-400">₺${o.sellPrice}</span></div>
            </div>`;
        }).join('') : `<div class="text-xs text-slate-500 py-2">Bu ürün henüz satılmadı.</div>`;

        adminHtml = `
            <div class="mt-4 p-4 bg-slate-950 rounded-xl border border-slate-800 space-y-3">
                <div class="flex justify-between items-center border-b border-slate-800 pb-2 text-xs">
                    <span class="text-slate-400">Birim Maliyet: <strong class="text-amber-400">₺${Number(p.costProfile || 0).toFixed(2)}</strong>${p.batchQty > 1 ? ` <span class="text-[10px] text-slate-500">(${p.batchQty} adetlik basım)</span>` : ''}</span>
                    <span class="font-extrabold text-sky-400">Net Kâr: +₺${profit.toFixed(2)}</span>
                </div>
                <div class="flex flex-wrap gap-1.5">${reqMats} ${reqCons}</div>
                <div class="grid grid-cols-2 gap-2 pt-1">
                    <button onclick="produceProductUnit('${p.id}'); closeProductModal()" class="bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs py-2.5 rounded-xl"><i class="fa-solid fa-industry"></i> +1 Üret (Stoktan Düş)</button>
                    <button onclick="produceBatchPrompt('${p.id}'); closeProductModal()" class="bg-indigo-600/30 hover:bg-indigo-600 text-indigo-200 hover:text-white font-bold text-xs py-2.5 rounded-xl transition"><i class="fa-solid fa-layer-group"></i> Toplu Üret</button>
                    <button onclick="openColorVariant('${p.id}')" class="bg-fuchsia-600/20 hover:bg-fuchsia-600 text-fuchsia-300 hover:text-white font-bold text-xs py-2.5 rounded-xl transition"><i class="fa-solid fa-palette"></i> Renk Ekle</button>
                    <button onclick="duplicateProduct('${p.id}')" class="bg-emerald-600/20 hover:bg-emerald-600 text-emerald-300 hover:text-white font-bold text-xs py-2.5 rounded-xl transition"><i class="fa-solid fa-copy"></i> Çoğalt</button>
                    <button onclick="openEditProduct('${p.id}')" class="bg-sky-600/20 hover:bg-sky-600 text-sky-300 hover:text-white font-bold text-xs py-2.5 rounded-xl transition"><i class="fa-solid fa-pen"></i> Fiyat / Stok Düzenle</button>
                    <button onclick="deleteCatalogProduct('${p.id}'); closeProductModal()" class="bg-rose-600/20 hover:bg-rose-600 text-rose-400 hover:text-white font-bold text-xs py-2.5 rounded-xl transition"><i class="fa-solid fa-trash"></i> Ürünü Sil</button>
                    ${p.modelLink ? `<a href="${p.modelLink}" target="_blank" class="col-span-2 bg-slate-800 text-center text-sky-300 font-bold text-xs py-2 rounded-xl"><i class="fa-solid fa-link"></i> Model Kaynak Linkini Aç</a>` : ''}
                </div>

                <!-- Açılır/Kapanır Ürün Satış Geçmişi -->
                <div class="pt-2 border-t border-slate-800">
                    <button type="button" onclick="document.getElementById('adminProdSalesBox').classList.toggle('hidden')" class="w-full flex items-center justify-between bg-slate-900 hover:bg-slate-800 px-3 py-2.5 rounded-xl text-xs font-bold text-indigo-300 transition">
                        <span><i class="fa-solid fa-chart-pie mr-1.5"></i> Ürün Satış Karnesi (${totalSold} Adet Satıldı)</span>
                        <i class="fa-solid fa-chevron-down text-[10px]"></i>
                    </button>
                    <div id="adminProdSalesBox" class="hidden mt-2 p-3 bg-slate-900/70 rounded-xl border border-slate-800 space-y-2">
                        <div class="grid grid-cols-3 gap-2 text-center bg-slate-950 p-2 rounded-lg text-[11px]">
                            <div><div class="text-slate-400">Toplam Satış</div><div class="font-extrabold text-white">${totalSold} Adet</div></div>
                            <div><div class="text-slate-400">Toplam Ciro</div><div class="font-extrabold text-emerald-400">₺${totalRev.toFixed(0)}</div></div>
                            <div><div class="text-slate-400">Son Alan</div><div class="font-extrabold text-sky-400 truncate">${lastCust}</div></div>
                        </div>
                        <div class="max-h-40 overflow-y-auto pr-1">${salesRows}</div>
                    </div>
                </div>
            </div>`;
    } else {
        adminHtml = `<div class="mt-3"><button onclick="produceProductUnit('${p.id}'); closeProductModal()" class="w-full bg-indigo-600 text-white font-bold text-xs py-3 rounded-xl"><i class="fa-solid fa-industry"></i> +1 Üret (Stoktan Düş)</button></div>`;
    }

    content.innerHTML = `
        ${galleryHtml}
        <div class="p-5">
            <div class="flex justify-between items-start">
                <div>
                    <h2 class="text-xl font-extrabold text-white">${p.name}</h2>
                    <span class="text-xs text-slate-400">${p.category || ''} • Hazır Stok: <strong class="${Number(p.stockCount) > 0 ? 'text-emerald-400' : 'text-rose-400'}">${p.stockCount || 0}</strong></span>
                </div>
                <div class="text-right text-xs font-bold">${priceLine(p)}</div>
            </div>
            ${p.description ? `<p class="text-xs text-slate-300 mt-2">${p.description}</p>` : ''}
            ${orderBoxHtml}
            ${adminHtml}
        </div>`;

    modal.classList.remove('hidden');
}

function closeProductModal() {
    document.getElementById('productModal')?.classList.add('hidden');
}

// VİTRİNDEN SİPARİŞ VERME
async function orderFromModal(prodId) {
    const p = catalog.find(x => x.id === prodId);
    if (!p) return;
    const custId = document.getElementById('modalOrderCustomer')?.value || "";
    const custObj = customers.find(c => c.id === custId);
    const platform = document.getElementById('modalOrderPlatform')?.value || "Elden";
    const price = parseFloat(document.getElementById('modalOrderPrice')?.value) || Number(p.sellPrice || 0);
    const packSz = parseInt(document.getElementById('modalOrderPack')?.value, 10) || packOptionsOf(p)[0].size;
    const now = new Date();

    await db.collection('guven3d_siparisler').add({
        date: now.toISOString(),
        dateDisplay: `${now.getDate()} ${now.toLocaleString('tr-TR', { month: 'short' })} ${now.getHours()}:${String(now.getMinutes()).padStart(2,'0')}`,
        productId: p.id,
        productName: p.name,
        image: (p.images && p.images.length) ? p.images[0] : (p.image || ""),
        customerId: custId,
        customerName: custObj ? custObj.name : "Elden / Kayıtsız",
        platform: platform,
        commissionRate: platform === 'Dolap' ? dolapCommissionRate : 0,
        dolapKargo: platform === 'Dolap' ? dolapKargoRate : 0,
        dolapKoli: platform === 'Dolap' ? dolapKoliRate : 0,
        cost: Number((pieceCostOf(p) * packSz).toFixed(2)),
        packSize: packSz,
        sellPrice: price,
        status: "Beklemede"
    });

    closeProductModal();
    switchOrderSubTab('active');
    navSwitch('tabSiparisler');
    showToast("Sipariş oluşturuldu ve Beklemede listesine eklendi!");
}

// ÜRETİM
async function produceProductUnit(prodId, qty = 1) {
    const p = catalog.find(x => x.id === prodId);
    if (!p) return;
    const b = Math.max(1, Number(p.batchQty) || 1);
    for (const r of (p.reqMaterials || [])) { const m = materials.find(x => x.id === r.id); if (!m || m.stock < r.weight / b * qty) return showToast(`${m ? m.name : 'Filament'} stoğu yetersiz!`, "error"); }
    for (const r of (p.reqConsumables || [])) { const c = consumables.find(x => x.id === r.id); if (!c || c.stock < r.qty / b * qty) return showToast(`${c ? c.name : 'Malzeme'} stoğu yetersiz!`, "error"); }

    for (const r of (p.reqMaterials || [])) { const m = materials.find(x => x.id === r.id); if (m) {
            await db.collection('guven3d_filamentler').doc(m.id).update({ stock: m.stock - r.weight / b * qty });
            logStock(m.id, m.name, 'kullanım', -(r.weight / b * qty), p.name);
        } }
    for (const r of (p.reqConsumables || [])) { const c = consumables.find(x => x.id === r.id); if (c) await db.collection('guven3d_sarf').doc(c.id).update({ stock: c.stock - r.qty / b * qty }); }
    await db.collection('guven3d_urunler').doc(p.id).update({ stockCount: (p.stockCount || 0) + qty });
    showToast("Üretildi ve stoklardan düşüldü!");
}

// SİPARİŞ SÜREÇ YÖNETİMİ (BEKLEMEDE -> HAZIRLANIYOR -> KARGODA -> TAMAMLANDI ARŞİVİ)
function switchOrderSubTab(sub) {
    currentOrderSubTab = sub;
    const btnAct = document.getElementById('btnShowActiveOrders');
    const btnComp = document.getElementById('btnShowCompletedOrders');
    if (sub === 'active') {
        btnAct.className = "px-3 py-1.5 rounded-lg text-xs font-bold bg-indigo-600 text-white transition";
        btnComp.className = "px-3 py-1.5 rounded-lg text-xs font-bold text-slate-400 hover:text-white transition";
    } else {
        btnComp.className = "px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 text-white transition";
        btnAct.className = "px-3 py-1.5 rounded-lg text-xs font-bold text-slate-400 hover:text-white transition";
    }
    renderOrders();
}

async function updateOrderStatus(orderId, newStatus) {
    const ord = orders.find(o => o.id === orderId);
    if (!ord) return;

    const wasDone = ord.status === "Tamamlandı" || ord.status === "Ödendi";
    const isDone = newStatus === "Tamamlandı";
    const prod = ord.productId ? catalog.find(p => p.id === ord.productId) : null;

    if (prod) {
        const current = Number(prod.stockCount) || 0;
        const pack = Math.max(1, Number(ord.packSize) || Number(prod.packSize) || 1);
        if (isDone && !wasDone && current >= pack) {
            await db.collection('guven3d_urunler').doc(prod.id).update({ stockCount: current - pack });
        } else if (!isDone && wasDone) {
            await db.collection('guven3d_urunler').doc(prod.id).update({ stockCount: current + pack });
        }
    }

    await db.collection('guven3d_siparisler').doc(orderId).update({ status: newStatus });
    showToast(`Sipariş durumu "${newStatus}" olarak güncellendi!`);
}

function renderOrders() {
    const c = document.getElementById('ordersListContainer');
    const activeList = orders.filter(o => !o.status || (o.status !== "Tamamlandı" && o.status !== "Ödendi"));
    const completedList = orders.filter(o => o.status === "Tamamlandı" || o.status === "Ödendi");

    if (document.getElementById('badgeOrderCount')) document.getElementById('badgeOrderCount').textContent = activeList.length;
    if (document.getElementById('countActiveOrders')) document.getElementById('countActiveOrders').textContent = activeList.length;
    if (document.getElementById('countCompletedOrders')) document.getElementById('countCompletedOrders').textContent = completedList.length;

    if (!c) return;
    const listToShow = currentOrderSubTab === 'active' ? activeList : completedList;

    if (!listToShow.length) {
        c.innerHTML = `<div class="text-center py-8 text-xs text-slate-400">${currentOrderSubTab === 'active' ? 'Bekleyen aktif sipariş yok.' : 'Tamamlanmış sipariş bulunmuyor.'}</div>`;
        return;
    }

    c.innerHTML = listToShow.map(o => {
        const custName = customers.find(cu => cu.id === o.customerId)?.name || o.customerName || "Elden / Kayıtsız";
        const st = o.status === "Ödendi" ? "Tamamlandı" : (o.status || "Beklemede");
        const badgeCol = st === "Beklemede" ? "bg-amber-500/20 text-amber-300 border-amber-500/40" : st === "Hazırlanıyor" ? "bg-indigo-500/20 text-indigo-300 border-indigo-500/40" : st === "Kargoda" ? "bg-sky-500/20 text-sky-300 border-sky-500/40" : "bg-emerald-500/20 text-emerald-300 border-emerald-500/40";

        return `
        <div class="bg-slate-900/90 border border-slate-800 rounded-xl p-3.5 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
            <div class="flex items-center gap-3">
                ${o.image ? `<img src="${o.image}" onclick="openLightbox('${o.image}')" class="w-12 h-12 rounded-lg object-cover cursor-zoom-in">` : ''}
                <div>
                    <div class="flex items-center gap-2 flex-wrap">
                        <span class="font-extrabold text-white text-sm">${o.productName}</span>
                        <span class="text-[10px] px-2 py-0.5 rounded-full border font-bold ${badgeCol}">${st}</span>
                        <span class="text-[10px] bg-slate-800 text-slate-300 px-2 py-0.5 rounded">${o.platform}</span>
                    </div>
                    <div class="text-xs text-slate-400 mt-1"><i class="fa-regular fa-user text-[10px]"></i> ${custName} • ${o.dateDisplay || ''}</div>
                </div>
            </div>
            <div class="flex items-center gap-2 w-full sm:w-auto justify-between sm:justify-end">
                <select onchange="updateOrderStatus('${o.id}', this.value)" class="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white font-bold">
                    <option value="Beklemede" ${st === 'Beklemede' ? 'selected' : ''}>⏳ Beklemede</option>
                    <option value="Hazırlanıyor" ${st === 'Hazırlanıyor' ? 'selected' : ''}>⚙️ Hazırlanıyor</option>
                    <option value="Kargoda" ${st === 'Kargoda' ? 'selected' : ''}>📦 Kargoda</option>
                    <option value="Tamamlandı" ${st === 'Tamamlandı' ? 'selected' : ''}>✅ Tamamlandı</option>
                </select>
                <div class="text-right min-w-[60px]">
                    <div class="text-emerald-400 font-extrabold text-sm">₺${Number(o.sellPrice || 0).toFixed(0)}</div>
                </div>
                ${isAdmin ? `<button onclick="deleteOrder('${o.id}')" class="text-rose-500 hover:bg-rose-500/20 p-2 rounded-lg"><i class="fa-solid fa-trash"></i></button>` : ''}
            </div>
        </div>`;
    }).join('');
}

function populateOrderFormSelects() {
    setTimeout(populateNewOrderPack, 0);
    const pSel = document.getElementById('newOrderProductSelect');
    if (pSel) pSel.innerHTML = catalog.map(p => `<option value="${p.id}">${p.name} (₺${p.sellPrice})</option>`).join('');
    const cSel = document.getElementById('newOrderCustomerSelect');
    if (cSel) cSel.innerHTML = `<option value="">Elden / Kayıtsız</option>` + customers.map(c => `<option value="${c.id}">${c.name}</option>`).join('');
}

// MÜŞTERİLER VE MÜŞTERİ DETAY GEÇMİŞİ MODALI
function renderCustomers() {
    const c = document.getElementById('customersGridContainer');
    if (!c) return;
    if (!customers.length) { c.innerHTML = `<div class="col-span-full text-center py-8 text-xs text-slate-400">Kayıtlı müşteri yok.</div>`; return; }

    c.innerHTML = customers.map(u => {
        const custOrders = orders.filter(o => o.customerId === u.id || (o.customerName && o.customerName.toLowerCase() === u.name.toLowerCase()));
        const totalSpent = custOrders.reduce((a, b) => a + Number(b.sellPrice || 0), 0);
        return `
        <div onclick="openCustomerModal('${u.id}')" class="bg-slate-900/90 border border-slate-800 hover:border-sky-500/50 rounded-xl p-3.5 flex justify-between items-center cursor-pointer transition group">
            <div>
                <div class="flex items-center gap-2">
                    <span class="font-bold text-white text-sm">${u.name}</span>
                    ${u.nick ? `<span class="text-[11px] text-sky-400 bg-sky-500/10 px-1.5 rounded">@${u.nick}</span>` : ''}
                </div>
                <div class="text-[11px] text-slate-400 mt-1">${u.phone || 'Tel yok'} • ${u.platform || ''}</div>
                <div class="text-[11px] font-bold text-emerald-400 mt-1">${custOrders.length} Sipariş • Toplam: ₺${totalSpent.toFixed(0)}</div>
            </div>
            <div class="flex items-center gap-2">
                <span class="text-xs text-slate-500 group-hover:text-sky-400"><i class="fa-solid fa-chevron-right"></i></span>
                ${isAdmin ? `<button onclick="event.stopPropagation(); deleteCustomer('${u.id}')" class="text-rose-500 hover:bg-rose-500/20 p-2 rounded-lg"><i class="fa-solid fa-trash"></i></button>` : ''}
            </div>
        </div>`;
    }).join('');
}

function openCustomerModal(custId) {
    const u = customers.find(x => x.id === custId);
    if (!u) return;
    const custOrders = orders.filter(o => o.customerId === u.id || (o.customerName && o.customerName.toLowerCase() === u.name.toLowerCase()));
    const totalSpent = custOrders.reduce((a, b) => a + Number(b.sellPrice || 0), 0);

    const rows = custOrders.length ? custOrders.map(o => `
        <div class="bg-slate-950 border border-slate-800 rounded-xl p-3 flex justify-between items-center">
            <div class="flex items-center gap-3">
                ${o.image ? `<img src="${o.image}" class="w-10 h-10 rounded-lg object-cover">` : ''}
                <div>
                    <div class="text-xs font-extrabold text-white">${o.productName}</div>
                    <div class="text-[11px] text-slate-400">${o.dateDisplay || ''} • ${o.platform} • <span class="text-indigo-300">${o.status || 'Tamamlandı'}</span></div>
                </div>
            </div>
            <div class="text-sm font-extrabold text-emerald-400">₺${Number(o.sellPrice || 0).toFixed(0)}</div>
        </div>`).join('') : `<div class="text-center py-6 text-xs text-slate-500">Bu müşteriye ait sipariş kaydı bulunamadı.</div>`;

    document.getElementById('customerModalContent').innerHTML = `
        <div class="border-b border-slate-800 pb-3 mb-4">
            <h3 class="text-lg font-extrabold text-white">${u.name} ${u.nick ? `<span class="text-xs text-sky-400">@${u.nick}</span>` : ''}</h3>
            <p class="text-xs text-slate-400 mt-0.5">${u.phone || ''} • Platform: ${u.platform || '-'}</p>
        </div>
        <div class="grid grid-cols-2 gap-3 mb-4 bg-slate-950 p-3 rounded-xl border border-slate-800 text-center">
            <div><div class="text-[11px] text-slate-400">Aldığı Ürün Sayısı</div><div class="text-lg font-extrabold text-white">${custOrders.length} Adet</div></div>
            <div><div class="text-[11px] text-slate-400">Toplam Ödediği Tutar</div><div class="text-lg font-extrabold text-emerald-400">₺${totalSpent.toFixed(0)}</div></div>
        </div>
        <h4 class="text-xs font-bold text-slate-300 mb-2">Satın Alma Geçmişi</h4>
        <div class="space-y-2 max-h-80 overflow-y-auto pr-1">${rows}</div>
    `;
    document.getElementById('customerModal').classList.remove('hidden');
}

function closeCustomerModal() {
    document.getElementById('customerModal')?.classList.add('hidden');
}

// STOK, FİLAMENT VE SARF MALZEMELER
function renderMaterials() {
    const c = document.getElementById('materialsGridContainer');
    const bSel = document.getElementById('filterMatBrand');
    const sSel = document.getElementById('filterMatSeries');
    const cSel = document.getElementById('filterMatColor');
    if (!c || !bSel || !sSel || !cSel) return;

    const brands = [...new Set(materials.map(m => m.brand).filter(Boolean))].sort();
    const cb = bSel.value;
    bSel.innerHTML = `<option value="Tümü">Tüm Markalar</option>` + brands.map(b => `<option value="${esc(b)}">${esc(b)}</option>`).join('');
    if (brands.includes(cb)) bSel.value = cb;
    const bf = bSel.value;

    const inBrand = materials.filter(m => bf === "Tümü" || m.brand === bf);
    const series = [...new Set(inBrand.map(m => m.series).filter(Boolean))].sort();
    const cs = sSel.value;
    sSel.innerHTML = `<option value="Tümü">Tüm Seriler</option>` + series.map(s => `<option value="${esc(s)}">${esc(s)}</option>`).join('');
    if (series.includes(cs)) sSel.value = cs;
    sSel.classList.toggle('hidden', series.length === 0);
    const sf = sSel.value;

    const inSeries = inBrand.filter(m => sf === "Tümü" || m.series === sf);
    const colors = [...new Set(inSeries.map(m => m.color).filter(Boolean))].sort();
    const cc = cSel.value;
    cSel.innerHTML = `<option value="Tümü">Tüm Renkler</option>` + colors.map(col => `<option value="${esc(col)}">${esc(col)}</option>`).join('');
    if (colors.includes(cc)) cSel.value = cc;
    const cf = cSel.value;

    const filtered = inSeries.filter(m => cf === "Tümü" || m.color === cf);
    sortMaterials(filtered);
    c.innerHTML = filtered.map(m => `
        <div class="bg-slate-900/90 border border-slate-800 rounded-xl p-4">
            <div class="flex justify-between items-start mb-2">
                <div>
                    <h4 class="text-sm font-bold text-white">${esc(m.name)}</h4>
                    <p class="text-[10px] text-slate-400">${esc(m.brand || '')}${m.series ? ' • ' + esc(m.series) : ''} • Kg: ₺${Number(m.price)}</p>
                    ${matActivityLine(m)}
                </div>
                <span class="text-xs font-extrabold text-amber-400 bg-slate-950 px-2 py-1 rounded-lg border border-slate-800">${Number(m.stock)}g</span>
            </div>
            <div class="mt-2 pt-2 border-t border-slate-800 flex justify-between items-center">
                <div class="flex items-center gap-2">
                    <button onclick="manualStock('guven3d_filamentler','${m.id}','${esc(m.name)}','g')" class="text-[10px] bg-indigo-600/20 text-indigo-300 px-3 py-1.5 rounded"><i class="fa-solid fa-pen"></i> Stok Gir</button>
                    <button onclick="openMaterialHistory('${m.id}')" class="text-[10px] bg-slate-700/40 text-slate-300 px-3 py-1.5 rounded"><i class="fa-solid fa-clock-rotate-left"></i> Geçmiş</button>
                    <button onclick="openEditMaterial('${m.id}')" class="text-[10px] bg-sky-600/20 text-sky-300 px-3 py-1.5 rounded"><i class="fa-solid fa-sliders"></i> Düzenle</button>
                </div>
                <div class="flex items-center gap-2">
                    <span class="text-[10px] text-slate-400 bg-slate-950 px-2 py-1 rounded">${esc(m.type || 'PLA')}</span>
                    ${isAdmin ? `<button onclick="deleteMaterial('${m.id}')" class="text-rose-500 text-xs"><i class="fa-solid fa-trash"></i></button>` : ''}
                </div>
            </div>
        </div>`).join('');
}

let editingMaterialId = null;

function openEditMaterial(id) {
    const m = materials.find(x => x.id === id);
    if (!m) return;
    editingMaterialId = id;
    document.getElementById('editMatBrand').value = m.brand || '';
    document.getElementById('editMatSeries').value = m.series || '';
    document.getElementById('editMatType').value = m.type || 'PLA';
    document.getElementById('editMatColor').value = m.color || '';
    document.getElementById('editMatPrice').value = m.price ?? 650;
    document.getElementById('editMaterialModal').classList.remove('hidden');
}

function closeEditMaterial() {
    editingMaterialId = null;
    document.getElementById('editMaterialModal')?.classList.add('hidden');
}

async function saveEditMaterial() {
    if (!editingMaterialId) return;
    const brand = document.getElementById('editMatBrand').value.trim();
    const series = document.getElementById('editMatSeries').value.trim();
    const type = document.getElementById('editMatType').value;
    const color = document.getElementById('editMatColor').value.trim();
    const price = parseFloat(document.getElementById('editMatPrice').value);
    if (!brand || !color || isNaN(price)) return showToast("Marka, renk ve kg fiyatı zorunlu!", "error");
    const name = [brand, series, type, color].filter(Boolean).join(' ');
    await db.collection('guven3d_filamentler').doc(editingMaterialId).update({ brand, series, type, color, name, price });
    showToast("Filament güncellendi!");
    closeEditMaterial();
}

function renderConsumables() {
    const c = document.getElementById('consumablesGridContainer');
    if (!c) return;
    c.innerHTML = consumables.map(m => `
        <div class="bg-slate-900/90 border border-slate-800 rounded-xl p-4">
            <div class="flex justify-between items-start mb-2">
                <div>
                    <h4 class="text-sm font-bold text-white">${esc(m.name)}</h4>
                    <p class="text-[10px] text-slate-400">Birim: ₺${Number(m.unitPrice || 0).toFixed(2)} / ${esc(m.unit || 'Adet')}</p>
                </div>
                <span class="text-xs font-extrabold text-sky-400 bg-slate-950 px-2 py-1 rounded-lg border border-slate-800">${Number(m.stock)} ${esc(m.unit || '')}</span>
            </div>
            <div class="mt-2 pt-2 border-t border-slate-800 flex justify-between items-center">
                <div class="flex items-center gap-2">
                    <button onclick="manualStock('guven3d_sarf','${m.id}','${esc(m.name)}','${esc(m.unit || '')}')" class="text-[10px] bg-sky-600/20 text-sky-300 px-3 py-1.5 rounded"><i class="fa-solid fa-pen"></i> Stok Gir</button>
                    <button onclick="openEditConsumable('${m.id}')" class="text-[10px] bg-indigo-600/20 text-indigo-300 px-3 py-1.5 rounded"><i class="fa-solid fa-sliders"></i> Düzenle</button>
                </div>
                ${isAdmin ? `<button onclick="deleteConsumable('${m.id}')" class="text-rose-500 text-xs"><i class="fa-solid fa-trash"></i></button>` : ''}
            </div>
        </div>`).join('');
}

let editingConsumableId = null;

function openEditConsumable(id) {
    const m = consumables.find(x => x.id === id);
    if (!m) return;
    editingConsumableId = id;
    document.getElementById('editConsName').value = m.name || '';
    document.getElementById('editConsUnit').value = m.unit || 'Adet';
    document.getElementById('editConsStock').value = m.stock ?? 0;
    document.getElementById('editConsUnitPrice').value = Number(m.unitPrice || 0).toFixed(2);
    document.getElementById('editConsumableModal').classList.remove('hidden');
}

function closeEditConsumable() {
    editingConsumableId = null;
    document.getElementById('editConsumableModal')?.classList.add('hidden');
}

async function saveEditConsumable() {
    if (!editingConsumableId) return;
    const name = document.getElementById('editConsName').value.trim();
    const unit = document.getElementById('editConsUnit').value;
    const stock = parseFloat(document.getElementById('editConsStock').value);
    const unitPrice = parseFloat(document.getElementById('editConsUnitPrice').value);
    if (!name || isNaN(stock) || stock < 0 || isNaN(unitPrice) || unitPrice < 0) {
        return showToast("Ad, stok ve birim fiyat geçerli olmalı!", "error");
    }
    await db.collection('guven3d_sarf').doc(editingConsumableId).update({ name, unit, stock, unitPrice });
    showToast("Sarf malzemesi güncellendi!");
    closeEditConsumable();
}


let editingProductId = null;
let editImages = [];
let editHidden = [];   // vitrinde gizlenecek görseller      // düzenlenen ürünün görsel URL'leri
let editDeleteMap = {};   // görsel URL -> ImgBB silme bağlantısı
let editRemoved = [];     // kaydetmede ImgBB'den silinecek bağlantılar
let editAddedDel = [];    // bu oturumda eklenen görseller (vazgeçilirse silinir)

function collectDeleteUrls(p) {
    if (Array.isArray(p.imageDeleteList)) return p.imageDeleteList.map(x => x.del).filter(Boolean);
    if (Array.isArray(p.imageDeletes)) return p.imageDeletes.filter(Boolean);
    return [];
}

function openEditProduct(id) {
    const p = catalog.find(x => x.id === id);
    if (!p) return;
    editingProductId = id;
    editImages = (p.images && p.images.length) ? [...p.images] : (p.image ? [p.image] : []);
    editHidden = Array.isArray(p.hiddenImages) ? [...p.hiddenImages] : [];
    editDeleteMap = Object.fromEntries((p.imageDeleteList || []).map(x => [x.url, x.del]));
    editRemoved = [];
    editAddedDel = [];
    document.getElementById('editName').value = p.name || '';
    document.getElementById('editCategory').value = p.category || 'Hediyelik';
    document.getElementById('editPrice').value = p.sellPrice ?? 0;
    document.getElementById('editStock').value = p.stockCount ?? 0;
    document.getElementById('editTags').value = p.tags || '';
    document.getElementById('editDesc').value = p.description || '';
    document.getElementById('editDolapPrice').value = p.dolapPrice ?? '';
    document.getElementById('editFamily').value = p.family || p.name || '';
    document.getElementById('editColor').value = p.color || '';
    document.getElementById('editBatch').value = p.batchQty || 1;
    document.getElementById('editPack').value = p.packSize || 1;
    extraPacks.edit = packOptionsOf(p).slice(1).map(o => ({ ...o }));
    renderExtraPacks('edit');
    renderEditImages();
    document.getElementById('editProductModal').classList.remove('hidden');
}

function renderEditImages() {
    const c = document.getElementById('editImgList');
    if (!c) return;
    if (!editImages.length) {
        c.innerHTML = `<div class="col-span-4 text-center text-xs text-slate-500 py-4">Görsel yok</div>`;
        return;
    }
    const firstVisible = editImages.findIndex(u => !editHidden.includes(u));
    c.innerHTML = editImages.map((u, i) => {
        const hidden = editHidden.includes(u);
        return `
        <div class="relative aspect-square rounded-lg overflow-hidden border ${hidden ? 'border-amber-500/60' : 'border-slate-700'} bg-slate-950">
            <img src="${u}" class="w-full h-full object-cover ${hidden ? 'opacity-40' : ''}">
            <button type="button" onclick="removeEditImage(${i})" class="absolute top-1 right-1 w-6 h-6 rounded-full bg-rose-600 text-white text-[10px] flex items-center justify-center"><i class="fa-solid fa-xmark"></i></button>
            <button type="button" onclick="toggleEditImageVisibility(${i})" class="absolute bottom-1 right-1 px-1.5 py-0.5 rounded text-[9px] font-bold ${hidden ? 'bg-amber-500 text-slate-950' : 'bg-slate-950/80 text-white'}"><i class="fa-solid ${hidden ? 'fa-eye-slash' : 'fa-eye'}"></i> ${hidden ? 'Gizli' : 'Vitrinde'}</button>
            ${i === firstVisible ? '<span class="absolute top-1 left-1 text-[9px] font-bold bg-slate-950/80 text-white px-1.5 py-0.5 rounded">Kapak</span>' : ''}
        </div>`;
    }).join('');
}

function toggleEditImageVisibility(i) {
    const url = editImages[i];
    if (!url) return;
    editHidden = editHidden.includes(url) ? editHidden.filter(u => u !== url) : [...editHidden, url];
    renderEditImages();
}

function removeEditImage(i) {
    const url = editImages[i];
    editHidden = editHidden.filter(u => u !== editImages[i]);
    editImages.splice(i, 1);
    if (editDeleteMap[url]) {
        editRemoved.push(editDeleteMap[url]);
        delete editDeleteMap[url];
    }
    renderEditImages();
}

async function handleEditImageUpload(event) {
    const files = [...event.target.files];
    if (!files.length) return;
    showToast("Görseller yükleniyor...", "info");
    for (const f of files) {
        const fd = new FormData();
        fd.append("image", await compressImage(f));
        try {
            const res = await fetch(`https://api.imgbb.com/1/upload?key=${IMGBB_API_KEY}`, { method: "POST", body: fd });
            const data = await res.json();
            if (data && data.success) {
                const url = data.data.url;
                editImages.push(url);
                editDeleteMap[url] = data.data.delete_url || "";
                editAddedDel.push(data.data.delete_url || "");
                renderEditImages();
            } else {
                showToast("Bir görsel yüklenemedi!", "error");
            }
        } catch (e) {
            showToast("Bir görsel yüklenemedi!", "error");
        }
    }
    event.target.value = "";
}

function closeEditProduct() {
    // Kaydetmeden kapatılırsa bu oturumda eklenen görseller ImgBB'den silinir
    if (editingProductId) editAddedDel.forEach(deleteRemoteImage);
    editingProductId = null;
    editAddedDel = [];
    document.getElementById('editProductModal')?.classList.add('hidden');
}

async function saveEditProduct() {
    if (!editingProductId) return;
    const name = document.getElementById('editName').value.trim();
    const price = parseFloat(document.getElementById('editPrice').value);
    if (!name || isNaN(price)) return showToast("Ürün adı ve fiyat zorunlu!", "error");
    const stock = Math.max(0, parseInt(document.getElementById('editStock').value, 10) || 0);
    const editBatch = Math.max(1, parseInt(document.getElementById('editBatch').value, 10) || 1);
    const packs = readPacks('edit', document.getElementById('editPack').value, price, document.getElementById('editDolapPrice').value);
    const primary = packs[0];
    const cur = catalog.find(x => x.id === editingProductId) || {};
    const pieceCost = unitCostFor(cur.reqMaterials, cur.reqConsumables, cur.time, editBatch);

    await db.collection('guven3d_urunler').doc(editingProductId).update({
        name,
        family: document.getElementById('editFamily').value.trim() || name,
        color: document.getElementById('editColor').value.trim(),
        category: document.getElementById('editCategory').value,
        sellPrice: primary.price,
        dolapPrice: primary.dolapPrice,
        packSize: primary.size,
        packOptions: packs,
        stockCount: stock,
        tags: document.getElementById('editTags').value.trim(),
        description: document.getElementById('editDesc').value.trim(),
        batchQty: editBatch,
        pieceCost,
        costProfile: Number((pieceCost * primary.size).toFixed(4)),
        images: editImages,
        image: editImages[0] || "",
        hiddenImages: editHidden.filter(u => editImages.includes(u)),
        imageDeleteList: editImages.filter(u => editDeleteMap[u]).map(u => ({ url: u, del: editDeleteMap[u] })),
        imageDeletes: firebase.firestore.FieldValue.delete()
    });

    editRemoved.forEach(deleteRemoteImage);
    editAddedDel = [];
    editRemoved = [];
    showToast("Ürün güncellendi!");
    closeEditProduct();
}

// ImgBB'deki görseli silme bağlantısı üzerinden kaldırır (yanıt okunmaz)
function deleteRemoteImage(deleteUrl) {
    if (!deleteUrl) return;
    fetch(deleteUrl, { mode: 'no-cors' }).catch(() => {});
}

let talepler = [];
let pendingEditId = null;
let whatsappAktif = false;

function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function renderStockWarnings() {
    const el = document.getElementById('stockWarnings');
    if (!el) return;
    if (!isAdmin) { el.innerHTML = ''; el.classList.add('hidden'); return; }
    const items = [];
    materials.filter(m => Number(m.stock) < 100).forEach(m => items.push(`${esc(m.name)}: ${Number(m.stock)}g kaldı`));
    consumables.filter(c => Number(c.stock) <= 2).forEach(c => items.push(`${esc(c.name)}: ${Number(c.stock)} ${esc(c.unit)} kaldı`));
    catalog.filter(p => Number(p.stockCount) === 0).forEach(p => items.push(`${esc(p.name)}: stokta yok`));
    const broken = brokenRecipes().length;
    if (broken) items.unshift(`<button onclick="openRecipeRepair()" class="underline font-bold text-rose-300">${broken} üründe eksik filament/sarf: reçeteyi onar</button>`);
    if (!items.length) { el.innerHTML = ''; el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    el.innerHTML = `
        <div class="bg-amber-500/10 border border-amber-500/40 rounded-xl p-3 text-xs text-amber-200">
            <div class="font-extrabold mb-1.5"><i class="fa-solid fa-triangle-exclamation"></i> Dikkat (${items.length})</div>
            <ul class="space-y-0.5 list-disc pl-4">${items.map(i => `<li>${i}</li>`).join('')}</ul>
        </div>`;
}

function renderTalepler() {
    const c = document.getElementById('talepListContainer');
    const badge = document.getElementById('badgeTalep');
    if (badge) badge.textContent = talepler.length;
    if (!c) return;
    if (!talepler.length) {
        c.innerHTML = `<div class="text-center py-3 text-xs text-slate-500">Yeni talep yok.</div>`;
        return;
    }
    const sorted = [...talepler].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    c.innerHTML = sorted.map(t => {
        const tarih = t.createdAt ? new Date(t.createdAt).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
        const satirlar = (t.items || []).map(i =>
            `<div class="flex justify-between text-[11px] text-slate-300"><span>${Number(i.qty)}x ${esc(i.name)}</span><span>₺${Number(i.price) * Number(i.qty)}</span></div>`
        ).join('');
        return `
        <div class="bg-slate-900/90 border border-amber-500/30 rounded-xl p-3.5 space-y-2">
            <div class="flex justify-between items-center">
                <span class="font-extrabold text-white text-sm">${esc(t.customerName || 'İsimsiz müşteri')}</span>
                <span class="text-sm font-extrabold text-emerald-400">₺${Number(t.total || 0)}</span>
            </div>
            <div class="text-[11px] text-slate-400">${esc(t.customerPhone || 'Telefon yok')} • ${tarih}</div>
            <div class="bg-slate-950 rounded-lg p-2 space-y-1">${satirlar}</div>
            <div class="grid grid-cols-2 gap-2">
                <button onclick="convertTalep('${t.id}')" class="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs py-2 rounded-lg transition"><i class="fa-solid fa-check"></i> Siparişe Dönüştür</button>
                <button onclick="rejectTalep('${t.id}')" class="bg-rose-600/20 hover:bg-rose-600 text-rose-300 hover:text-white font-bold text-xs py-2 rounded-lg transition"><i class="fa-solid fa-xmark"></i> Reddet</button>
            </div>
        </div>`;
    }).join('');
}

async function convertTalep(id) {
    const t = talepler.find(x => x.id === id);
    if (!t) return;
    if (!confirm("Bu talep siparişlere eklensin mi?")) return;
    const now = new Date();
    const dateDisplay = `${now.getDate()} ${now.toLocaleString('tr-TR', { month: 'short' })} ${now.getHours()}:${String(now.getMinutes()).padStart(2, '0')}`;
    for (const item of (t.items || [])) {
        const prod = catalog.find(p => p.id === item.id);
        const qty = Math.max(1, parseInt(item.qty, 10) || 1);
        for (let i = 0; i < qty; i++) {
            await db.collection('guven3d_siparisler').add({
                date: now.toISOString(),
                dateDisplay,
                productId: item.id,
                productName: item.name,
                image: prod ? ((prod.images && prod.images.length) ? prod.images[0] : (prod.image || "")) : "",
                customerId: "",
                customerName: t.customerName || "Vitrin Müşterisi",
                customerPhone: t.customerPhone || "",
                platform: "Vitrin",
                cost: prod ? Number((pieceCostOf(prod) * (Number(item.pack) || 1)).toFixed(2)) : 0,
                packSize: Number(item.pack) || 1,
                sellPrice: Number(item.price) || 0,
                status: "Beklemede"
            });
        }
    }
    await db.collection('siparis_talepleri').doc(id).update({ status: "Siparişe Dönüştü" });
    showToast("Talep siparişlere eklendi!");
}

async function rejectTalep(id) {
    if (!confirm("Talep reddedilsin mi?")) return;
    await db.collection('siparis_talepleri').doc(id).update({ status: "Reddedildi" });
    showToast("Talep reddedildi.");
}

async function saveWhatsappSetting(v) {
    await db.collection('guven3d_ayarlar').doc('genel').set({ whatsappBildirim: !!v }, { merge: true });
    showToast(v ? "WhatsApp yönlendirmesi açıldı" : "WhatsApp yönlendirmesi kapatıldı");
}

async function duplicateProduct(id) {
    const p = catalog.find(x => x.id === id);
    if (!p) return;
    const copy = { ...p };
    delete copy.id;
    delete copy.imageDeleteList;
    delete copy.imageDeletes;
    copy.name = `${p.name} (kopya)`;
    copy.stockCount = 0;
    copy.color = '';
    copy.dateAdded = new Date().toISOString();
    const ref = await db.collection('guven3d_urunler').add(copy);
    pendingEditId = ref.id;
    closeProductModal();
    showToast("Kopya oluşturuldu, düzenleme açılıyor...");
}

let fires = [];

function fireGramBase() {
    const matId = document.getElementById('fireMaterial')?.value;
    const p = catalog.find(x => x.id === document.getElementById('fireProduct')?.value);
    if (!p || !matId) return 0;
    // Ürün reçetesi tüm tablanın toplam gramajını tutar
    return (p.reqMaterials || []).filter(r => r.id === matId).reduce((a, r) => a + (Number(r.weight) || 0), 0);
}

function recomputeFireGram() {
    const base = fireGramBase();
    const total = Number(document.getElementById('fireTotalLayers').value) || 0;
    const failed = Number(document.getElementById('fireFailedLayer').value) || 0;
    if (base > 0) {
        const grams = (total > 0 && failed > 0) ? base * Math.min(failed, total) / total : base;
        document.getElementById('fireGram').value = Math.round(grams * 10) / 10;
    }
    updateFireCostHint();
}

function updateFireCostHint() {
    const mat = materials.find(x => x.id === document.getElementById('fireMaterial')?.value);
    const grams = parseFloat(document.getElementById('fireGram')?.value) || 0;
    const hint = document.getElementById('fireCostHint');
    if (!hint) return;
    hint.textContent = (mat && grams > 0) ? `Tahmini kayıp: ₺${(grams * Number(mat.price) / 1000).toFixed(2)}` : '';
}

function populateFireSelects() {
    const ms = document.getElementById('fireMaterial');
    const ps = document.getElementById('fireProduct');
    if (ms && ms.options.length !== materials.length) {
        const v = ms.value;
        ms.innerHTML = materials.map(m => `<option value="${m.id}">${esc(m.name)} (${Number(m.stock)}g)</option>`).join('');
        if (materials.some(m => m.id === v)) ms.value = v;
    }
    if (ps && ps.options.length !== catalog.length + 1) {
        const v = ps.value;
        ps.innerHTML = `<option value="">Ürün seçmeden</option>` + catalog.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
        if (catalog.some(p => p.id === v)) ps.value = v;
    }
}

async function saveFire() {
    const mat = materials.find(x => x.id === document.getElementById('fireMaterial').value);
    const grams = parseFloat(document.getElementById('fireGram').value);
    if (!mat || !(grams > 0)) return showToast("Filament ve gram girin!", "error");
    const p = catalog.find(x => x.id === document.getElementById('fireProduct').value);
    const now = new Date();
    const cost = Number((grams * Number(mat.price) / 1000).toFixed(2));
    await db.collection('guven3d_fire').add({
        date: now.toISOString(),
        dateDisplay: `${now.getDate()} ${now.toLocaleString('tr-TR', { month: 'short' })} ${now.getHours()}:${String(now.getMinutes()).padStart(2, '0')}`,
        materialId: mat.id,
        materialName: mat.name,
        productId: p ? p.id : "",
        productName: p ? p.name : "",
        grams,
        layersTotal: Number(document.getElementById('fireTotalLayers').value) || 0,
        layersFailed: Number(document.getElementById('fireFailedLayer').value) || 0,
        note: document.getElementById('fireNote').value.trim(),
        cost
    });
    await db.collection('guven3d_filamentler').doc(mat.id).update({ stock: Math.max(0, Number(mat.stock) - grams) });
    logStock(mat.id, mat.name, 'fire', -grams, p ? p.name : '', document.getElementById('fireNote').value.trim());
    ['fireTotalLayers', 'fireFailedLayer', 'fireGram', 'fireNote'].forEach(id => document.getElementById(id).value = '');
    updateFireCostHint();
    showToast("Fire kaydı eklendi, filament stoğu düşüldü.");
}

function renderFires() {
    const c = document.getElementById('fireListContainer');
    if (!c) return;
    if (!fires.length) { c.innerHTML = `<div class="text-center py-2 text-xs text-slate-500">Fire kaydı yok.</div>`; return; }
    c.innerHTML = fires.slice(0, 20).map(f => `
        <div class="flex justify-between items-center bg-slate-950 rounded-lg p-2.5 text-xs gap-2">
            <div class="min-w-0">
                <div class="font-bold text-white truncate">${esc(f.materialName)} • ${Number(f.grams)}g</div>
                <div class="text-[10px] text-slate-400 truncate">${esc(f.productName || 'Ürün yok')}${f.layersFailed ? ` • ${f.layersFailed}/${f.layersTotal} katman` : ''}${f.note ? ` • ${esc(f.note)}` : ''} • ${esc(f.dateDisplay || '')}</div>
            </div>
            <div class="flex items-center gap-2 shrink-0">
                <span class="text-rose-300 font-bold">₺${Number(f.cost || 0).toFixed(2)}</span>
                ${isAdmin ? `<button onclick="deleteFire('${f.id}')" class="text-rose-500 hover:bg-rose-500/20 p-1.5 rounded-lg"><i class="fa-solid fa-trash"></i></button>` : ''}
            </div>
        </div>`).join('');
}

async function deleteFire(id) {
    const f = fires.find(x => x.id === id);
    if (!f) return;
    if (!confirm("Fire kaydı silinsin mi? Filament stoğu geri eklenecek.")) return;
    const mat = materials.find(x => x.id === f.materialId);
    if (mat) await db.collection('guven3d_filamentler').doc(mat.id).update({ stock: Number(mat.stock) + Number(f.grams) });
    await db.collection('guven3d_fire').doc(id).delete();
    showToast("Fire kaydı silindi, stok geri eklendi.");
}

function brokenRecipes() {
    if (!materials.length) return [];
    const out = [];
    catalog.forEach(p => {
        const mats = (p.reqMaterials || []).filter(r => !materials.some(m => m.id === r.id));
        const cons = (p.reqConsumables || []).filter(r => !consumables.some(c => c.id === r.id));
        if (mats.length || cons.length) out.push({ p, mats, cons });
    });
    return out;
}

function openRecipeRepair() {
    document.getElementById('repairModal').classList.remove('hidden');
    renderRepairContent();
}

function closeRecipeRepair() {
    document.getElementById('repairModal')?.classList.add('hidden');
}



let stockLogs = [];

function logStock(materialId, materialName, type, amount, productName = '', note = '') {
    const now = new Date();
    return db.collection('guven3d_stok_hareket').add({
        date: now.toISOString(),
        dateDisplay: `${now.getDate()} ${now.toLocaleString('tr-TR', { month: 'short' })} ${now.getHours()}:${String(now.getMinutes()).padStart(2, '0')}`,
        materialId, materialName, type, amount: Number(amount) || 0, productName, note
    }).catch(() => {});
}

function labelOf(type) {
    return ({ 'giriş': 'Stok girişi', 'kullanım': 'Üretimde kullanıldı', 'fire': 'Fire', 'düzeltme': 'Stok düzeltme' })[type] || type;
}

function lastLogOf(materialId, types) {
    return stockLogs.find(l => l.materialId === materialId && types.includes(l.type));
}

function matActivityLine(m) {
    const inLog = lastLogOf(m.id, ['giriş']);
    const useLog = lastLogOf(m.id, ['kullanım', 'fire']);
    const useText = useLog ? `${useLog.productName || labelOf(useLog.type)} (${useLog.dateDisplay || ''})` : '—';
    return `<div class="text-[10px] text-slate-500 mt-0.5">Son giriş: ${esc(inLog ? inLog.dateDisplay : '—')} • Son kullanım: ${esc(useText)}</div>`;
}

function openMaterialHistory(id) {
    const m = materials.find(x => x.id === id);
    if (!m) return;
    document.getElementById('historyTitle').textContent = m.name;
    const list = stockLogs.filter(l => l.materialId === id).slice(0, 100);
    document.getElementById('historyContent').innerHTML = list.length ? list.map(l => `
        <div class="flex justify-between items-center bg-slate-950 rounded-lg p-2.5 text-xs gap-2">
            <div class="min-w-0">
                <div class="font-bold text-white">${esc(labelOf(l.type))}${l.productName ? ' • ' + esc(l.productName) : ''}</div>
                <div class="text-[10px] text-slate-400">${esc(l.dateDisplay || '')}${l.note ? ' • ' + esc(l.note) : ''}</div>
            </div>
            <span class="font-extrabold shrink-0 ${Number(l.amount) >= 0 ? 'text-emerald-400' : 'text-rose-400'}">${Number(l.amount) > 0 ? '+' : ''}${Number(l.amount)}g</span>
        </div>`).join('') : `<div class="text-center text-xs text-slate-500 py-4">Hareket kaydı yok. (Kayıtlar bu özellikten sonra tutulmaya başlar.)</div>`;
    document.getElementById('historyModal').classList.remove('hidden');
}

function closeMaterialHistory() {
    document.getElementById('historyModal')?.classList.add('hidden');
}

function renderRepairContent() {
    const c = document.getElementById('repairContent');
    if (!c) return;
    const list = brokenRecipes();
    if (!list.length) {
        c.innerHTML = `<div class="text-center text-xs text-slate-400 py-4">Eksik reçete kalmadı.</div>`;
        return;
    }
    const matList = `<datalist id="repairMatList">${materials.map(m => `<option value="${esc(m.name)}"></option>`).join('')}</datalist>`;
    const conList = `<datalist id="repairConList">${consumables.map(m => `<option value="${esc(m.name)}"></option>`).join('')}</datalist>`;
    c.innerHTML = matList + conList + list.map(({ p, mats, cons }) => `
        <div id="repair_${p.id}" class="bg-slate-950 border border-slate-800 rounded-xl p-3 space-y-2">
            <div class="text-sm font-bold text-white">${esc(p.name)}</div>
            ${mats.map(r => `
                <div class="space-y-1">
                    <span class="text-[11px] text-rose-300">${Number(r.weight)}g filament (silinmiş) için yeni filamenti yazın:</span>
                    <input readonly onclick="openPicker('mat', this)" data-kind="mat" data-old="${r.id}" placeholder="Filament seç..." class="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white">
                </div>`).join('')}
            ${cons.map(r => `
                <div class="space-y-1">
                    <span class="text-[11px] text-sky-300">${Number(r.qty)} adet sarf (silinmiş) için yeni malzemeyi yazın:</span>
                    <input readonly onclick="openPicker('con', this)" data-kind="con" data-old="${r.id}" placeholder="Malzeme seç..." class="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white">
                </div>`).join('')}
            <button onclick="saveRecipeRepair('${p.id}')" class="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs py-2 rounded-lg transition">Reçeteyi Kaydet</button>
        </div>`).join('');
}

async function saveRecipeRepair(pid) {
    const p = catalog.find(x => x.id === pid);
    if (!p) return;
    const box = document.getElementById('repair_' + pid);
    const byName = (arr, name) => {
        const n = String(name || '').trim().toLowerCase();
        return n ? (arr.find(x => String(x.name || '').trim().toLowerCase() === n) || null) : null;
    };
    const map = {};
    box.querySelectorAll('[data-kind]').forEach(el => {
        const found = el.dataset.kind === 'mat' ? byName(materials, el.value) : byName(consumables, el.value);
        if (found) map[el.dataset.kind + '|' + el.dataset.old] = found.id;
    });
    const newMats = (p.reqMaterials || []).map(r =>
        materials.some(m => m.id === r.id) ? r : { id: map['mat|' + r.id] || r.id, weight: r.weight });
    const newCons = (p.reqConsumables || []).map(r =>
        consumables.some(c => c.id === r.id) ? r : { id: map['con|' + r.id] || r.id, qty: r.qty });
    const pieceCost = unitCostFor(newMats, newCons, p.time, p.batchQty || 1);
    const costProfile = Number((pieceCost * (p.packSize || 1)).toFixed(4));
    await db.collection('guven3d_urunler').doc(pid).update({ reqMaterials: newMats, reqConsumables: newCons, pieceCost, costProfile });
    showToast("Reçete onarıldı!");
}

let dolapCommissionRate = 15;
let dolapKargoRate = 0;
let dolapKoliRate = 0;
let vitrinFiyatModu = 'dukkan';

async function saveDolapCommission(v) {
    const rate = parseFloat(v);
    if (isNaN(rate) || rate < 0 || rate > 100) return showToast("Oran 0-100 arasında olmalı!", "error");
    await db.collection('guven3d_ayarlar').doc('genel').set({ dolapKomisyon: rate }, { merge: true });
    showToast("Dolap komisyonu güncellendi!");
}

let pickerTarget = null;
let pickerKind = 'mat';

function openPicker(kind, inputEl) {
    pickerKind = kind;
    pickerTarget = inputEl;
    document.getElementById('pickerSearch').value = '';
    document.getElementById('pickerTitle').textContent = kind === 'mat' ? 'Filament Seç' : 'Sarf Malzeme Seç';
    renderPicker();
    document.getElementById('pickerModal').classList.remove('hidden');
}

function closePicker() {
    pickerTarget = null;
    document.getElementById('pickerModal')?.classList.add('hidden');
}

function renderPicker() {
    const q = (document.getElementById('pickerSearch').value || '').toLowerCase().trim();
    const all = pickerKind === 'mat' ? materials : consumables;
    const list = all
        .filter(x => !q || String(x.name || '').toLowerCase().includes(q))
        .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'tr'));
    const c = document.getElementById('pickerList');
    if (!list.length) {
        c.innerHTML = `<div class="text-center text-xs text-slate-500 py-6">Sonuç bulunamadı.</div>`;
        return;
    }
    c.innerHTML = list.map(x => `
        <button type="button" onclick="pickItem('${x.id}')" class="w-full text-left bg-slate-950 hover:bg-slate-800 border border-slate-800 rounded-xl p-3 transition">
            <div class="text-sm font-bold text-white">${esc(x.name)}</div>
            <div class="text-[10px] text-slate-400">${pickerKind === 'mat'
                ? `Stok: ${Number(x.stock)}g • ₺${Number(x.price)}/kg`
                : `Stok: ${Number(x.stock)} ${esc(x.unit || '')} • ₺${Number(x.unitPrice || 0).toFixed(2)}/${esc(x.unit || 'birim')}`}</div>
        </button>`).join('');
}

function pickItem(id) {
    const all = pickerKind === 'mat' ? materials : consumables;
    const x = all.find(i => i.id === id);
    if (x && pickerTarget) {
        pickerTarget.value = x.name;
        pickerTarget.dataset.id = x.id;
        pickerTarget.dispatchEvent(new Event('change'));
        if (pickerTarget.dataset.row !== undefined) {
            const arr = pickerKind === 'mat' ? tempReqMaterials : tempReqConsumables;
            const idx = Number(pickerTarget.dataset.row);
            if (arr[idx]) arr[idx].id = x.id;
            calculateCurrentRecipeCost();
        }
    }
    closePicker();
}

let colorVariantSourceId = null;

function updateVariantName(color) {
    const fam = window.cvFamily || '';
    document.getElementById('vName').value = color.trim() ? `${fam} - ${color.trim()}` : fam;
}

function openColorVariant(pid) {
    const p = catalog.find(x => x.id === pid);
    if (!p) return;
    colorVariantSourceId = pid;
    window.cvFamily = p.family || p.name;
    const mats = p.reqMaterials || [];
    const firstMat = materials.find(m => m.id === (mats[0] || {}).id);
    document.getElementById('vMaterialList').innerHTML = materials.map(m => `<option value="${esc(m.name)}"></option>`).join('');
    document.getElementById('vColor').value = '';
    document.getElementById('vName').value = `${window.cvFamily} - `;
    document.getElementById('vMaterial').value = firstMat ? firstMat.name : '';
    document.getElementById('vWeight').value = mats[0] ? Number(mats[0].weight) : '';
    document.getElementById('vBatch').value = p.batchQty || 1;
    document.getElementById('vPrice').value = p.sellPrice ?? '';
    document.getElementById('colorVariantModal').classList.remove('hidden');
}

function closeColorVariant() {
    colorVariantSourceId = null;
    document.getElementById('colorVariantModal')?.classList.add('hidden');
}

async function saveColorVariant() {
    const src = catalog.find(x => x.id === colorVariantSourceId);
    if (!src) return;
    const color = document.getElementById('vColor').value.trim();
    const name = document.getElementById('vName').value.trim();
    const matName = document.getElementById('vMaterial').value.trim().toLowerCase();
    const mat = materials.find(m => m.id === document.getElementById('vMaterial').dataset.id)
        || materials.find(m => String(m.name || '').trim().toLowerCase() === matName);
    const weight = parseFloat(document.getElementById('vWeight').value);
    const batch = Math.max(1, parseInt(document.getElementById('vBatch').value, 10) || 1);
    const price = parseFloat(document.getElementById('vPrice').value);
    if (!color || !name) return showToast("Renk ve ürün adı zorunlu!", "error");
    if (!mat) return showToast("Filament listeden seçilmeli!", "error");
    if (!(weight > 0) || isNaN(price)) return showToast("Gramaj ve fiyat girin!", "error");

    // Kaynak ürün ailesiz ise, gruplanabilmesi için ailesini de kaydet
    const family = src.family || src.name;
    if (!src.family) await db.collection('guven3d_urunler').doc(src.id).update({ family });

    // İlk filament yeni renkteki filamentle değişir, diğerleri aynen kalır
    const srcMats = src.reqMaterials || [];
    const newMats = srcMats.length
        ? srcMats.map((r, i) => i === 0 ? { id: mat.id, weight } : r)
        : [{ id: mat.id, weight }];
    const cons = src.reqConsumables || [];

    const ref = await db.collection('guven3d_urunler').add({
        name, family, color,
        description: src.description || '',
        tags: src.tags || '',
        category: src.category || '',
        stockCount: 0,
        sellPrice: price,
        dolapPrice: 0,
        time: src.time || 0,
        images: [],
        image: '',
        reqMaterials: newMats,
        reqConsumables: cons,
        batchQty: batch,
        pieceCost: unitCostFor(newMats, cons, src.time || 0, batch),
        costProfile: Number((unitCostFor(newMats, cons, src.time || 0, batch) * (src.packSize || 1)).toFixed(4)),
        packSize: src.packSize || 1,
        packOptions: packOptionsOf(src).map(o => ({ ...o })),
        modelLink: src.modelLink || '',
        dateAdded: new Date().toISOString()
    });
    pendingEditId = ref.id;
    closeColorVariant();
    closeProductModal();
    showToast("Renk eklendi, şimdi fotoğrafını ekleyin.");
}

async function saveDolapSetting(key, v) {
    const val = parseFloat(v);
    if (isNaN(val) || val < 0) return showToast("Geçerli bir tutar girin!", "error");
    await db.collection('guven3d_ayarlar').doc('genel').set({ [key]: val }, { merge: true });
    showToast("Dolap ayarı kaydedildi!");
}

async function saveVitrinFiyatModu(v) {
    await db.collection('guven3d_ayarlar').doc('genel').set({ vitrinFiyatModu: v }, { merge: true });
    showToast(v === 'dolap' ? "Vitrin Dolap fiyatını gösterecek" : "Vitrin dükkan fiyatını gösterecek");
}

// Dolap fiyatı önerisi: (dükkan + kargo + koli) / (1 - komisyon)
function suggestDolapPrice() {
    const shop = parseFloat(document.getElementById('prodFinalPrice').value);
    if (isNaN(shop)) return showToast("Önce dükkan fiyatını girin!", "error");
    const v = Math.ceil((shop + dolapKargoRate + dolapKoliRate) / (1 - dolapCommissionRate / 100));
    document.getElementById('prodDolapPrice').value = v;
}

function priceLine(p) {
    const shop = Number(p.sellPrice || 0), dolap = Number(p.dolapPrice || 0);
    return `<span class="${vitrinFiyatModu === 'dukkan' ? 'text-emerald-400' : 'text-slate-500'}">Dükkan ₺${shop.toFixed(0)}</span> <span class="text-slate-600">•</span> <span class="${vitrinFiyatModu === 'dolap' ? 'text-emerald-400' : 'text-slate-500'}">Dolap ${dolap ? '₺' + dolap.toFixed(0) : '—'}</span>`;
}

function syncOrderPrice(id) {
    const p = catalog.find(x => x.id === id);
    if (!p) return;
    const opt = optionOf(p, document.getElementById('modalOrderPack')?.value);
    const plat = document.getElementById('modalOrderPlatform')?.value;
    document.getElementById('modalOrderPrice').value = plat === 'Dolap' ? opt.dolapPrice : opt.price;
}

function produceBatchPrompt(id) {
    const p = catalog.find(x => x.id === id);
    if (!p) return;
    const n = parseInt(prompt(`Tablada kaç adet çıktı? (tablada ${p.batchQty || 1} parça basılıyor)`, p.batchQty || 1), 10);
    if (!(n > 0)) return;
    produceProductUnit(id, n);
}

async function deleteCatalogProduct(id) {
    if (!confirm("Ürünü silmek istiyor musunuz? Görselleri de ImgBB'den silinecek.")) return;
    const p = catalog.find(x => x.id === id);
    if (p) collectDeleteUrls(p).forEach(deleteRemoteImage);
    await db.collection('guven3d_urunler').doc(id).delete();
    showToast("Ürün silindi!");
}
async function deleteOrder(id) { if (confirm("Siparişi silmek istiyor musunuz?")) await db.collection('guven3d_siparisler').doc(id).delete(); }
async function deleteMaterial(id) { if (confirm("Filamenti silmek istiyor musunuz?")) await db.collection('guven3d_filamentler').doc(id).delete(); }
async function deleteConsumable(id) { if (confirm("Malzemeyi silmek istiyor musunuz?")) await db.collection('guven3d_sarf').doc(id).delete(); }
async function deleteCustomer(id) { if (confirm("Müşteriyi silmek istiyor musunuz?")) await db.collection('guven3d_musteriler').doc(id).delete(); }

async function manualStock(col, id, name, unit) {
    const amt = prompt(`${name} için eklenecek miktarı (${unit}) girin:\n(Azaltmak için başına eksi koyun: -10)`);
    if (!amt) return;
    const d = parseFloat(amt);
    if (isNaN(d)) return;
    const item = col === 'guven3d_filamentler' ? materials.find(x => x.id === id) : consumables.find(x => x.id === id);
    if (item) {
        await db.collection(col).doc(id).update({ stock: Math.max(0, Number(item.stock || 0) + d) });
        if (col === 'guven3d_filamentler') logStock(id, item.name, d > 0 ? 'giriş' : 'düzeltme', d, '', 'Manuel');
    }
}

function updateDashboardStats() {
    renderStockWarnings();
    populateFireSelects();
    if (!document.getElementById('repairModal')?.classList.contains('hidden')) renderRepairContent();
    if (!isAdmin) return;
    const fireTotal = fires.reduce((a, f) => a + Number(f.cost || 0), 0);
    if (document.getElementById('statFireLoss')) document.getElementById('statFireLoss').textContent = `₺${fireTotal.toFixed(0)}`;
    if (document.getElementById('statFireCount')) document.getElementById('statFireCount').textContent = `${fires.length} kayıt`;
    if (document.getElementById('statTotalProducts')) document.getElementById('statTotalProducts').textContent = catalog.length;
    if (document.getElementById('statTotalStockUnits')) document.getElementById('statTotalStockUnits').textContent = catalog.reduce((a, p) => a + (Number(p.stockCount) || 0), 0);
    const rev = orders.reduce((a, o) => a + (Number(o.sellPrice) || 0), 0);
    const cost = orders.reduce((a, o) => a + (Number(o.cost) || 0), 0);
    if (document.getElementById('statTotalRevenue')) document.getElementById('statTotalRevenue').textContent = `₺${rev.toFixed(0)}`;
    if (document.getElementById('statTotalProfit')) document.getElementById('statTotalProfit').textContent = `₺${(rev - cost - orders.filter(o => o.platform === 'Dolap').reduce((a, o) => a + Number(o.sellPrice || 0) * (o.commissionRate ?? dolapCommissionRate) / 100 + Number(o.dolapKargo || 0) + Number(o.dolapKoli || 0), 0)).toFixed(0)}`;
    if (document.getElementById('statOrderCountSub')) document.getElementById('statOrderCountSub').textContent = `${orders.length} sipariş`;
    if (document.getElementById('statTotalFilamentGrams')) document.getElementById('statTotalFilamentGrams').textContent = `${materials.reduce((a, m) => a + (Number(m.stock) || 0), 0)}g`;
}

document.addEventListener("DOMContentLoaded", () => {
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
    const savedUser = sessionStorage.getItem("azenia_logged_user");
    if (savedUser) { document.getElementById("adminLoginScreen").style.display = "none"; yetkileriUygula(savedUser); }

    document.getElementById("loginPass")?.addEventListener("keypress", e => { if (e.key === "Enter") firebaseLogin(); });
    document.querySelectorAll('.nav-btn').forEach(btn => btn.addEventListener('click', () => navSwitch(btn.getAttribute('data-tab'))));

    document.querySelectorAll('.inv-sub-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.inv-sub-btn').forEach(b => { b.classList.remove('active', 'text-indigo-400', 'border-indigo-500'); b.classList.add('text-slate-500', 'border-transparent'); });
            btn.classList.add('active', 'text-indigo-400', 'border-indigo-500');
            document.querySelectorAll('.inv-content').forEach(c => c.classList.add('hidden'));
            document.getElementById(btn.getAttribute('data-sub'))?.classList.remove('hidden');
        });
    });

    document.getElementById('prodImageInput')?.addEventListener('change', handleImageUpload);
    document.getElementById('editImgInput')?.addEventListener('change', handleEditImageUpload);
    document.getElementById('btnFireSave')?.addEventListener('click', saveFire);
    document.getElementById('newOrderProductSelect')?.addEventListener('change', populateNewOrderPack);
    ['fireMaterial', 'fireProduct'].forEach(id => document.getElementById(id)?.addEventListener('change', recomputeFireGram));
    ['fireTotalLayers', 'fireFailedLayer'].forEach(id => document.getElementById(id)?.addEventListener('input', recomputeFireGram));
    document.getElementById('fireGram')?.addEventListener('input', updateFireCostHint);
    document.getElementById('saveCatalogProductBtn')?.addEventListener('click', saveCatalogProduct);
    document.getElementById('addReqMaterialRowBtn')?.addEventListener('click', () => { if (materials.length) { tempReqMaterials.push({ id: materials[0].id, weight: 20 }); renderReqMaterialRows(); } });
    document.getElementById('addReqConsumableRowBtn')?.addEventListener('click', () => { if (consumables.length) { tempReqConsumables.push({ id: consumables[0].id, qty: 1 }); renderReqConsumablesRows(); } });

    document.getElementById('prodPrintTime')?.addEventListener('input', calculateCurrentRecipeCost);
    document.getElementById('prodBatchQty')?.addEventListener('input', calculateCurrentRecipeCost);
    document.getElementById('prodPackSize')?.addEventListener('input', calculateCurrentRecipeCost);
    document.getElementById('prodPrintTimeMin')?.addEventListener('input', calculateCurrentRecipeCost);
    document.getElementById('calcPrice2xBtn')?.addEventListener('click', () => { document.getElementById('prodFinalPrice').value = Math.ceil(calculateCurrentRecipeCost() * packSzNow() * 2); });
    document.getElementById('calcPrice3xBtn')?.addEventListener('click', () => { document.getElementById('prodFinalPrice').value = Math.ceil(calculateCurrentRecipeCost() * packSzNow() * 3); });
    document.getElementById('calcPrice4xBtn')?.addEventListener('click', () => { document.getElementById('prodFinalPrice').value = Math.ceil(calculateCurrentRecipeCost() * packSzNow() * 4); });

    document.getElementById('createOrderBtn')?.addEventListener('click', async () => {
        const p = catalog.find(x => x.id === document.getElementById('newOrderProductSelect').value);
        if (!p) return;
        const custId = document.getElementById('newOrderCustomerSelect').value;
        const custObj = customers.find(c => c.id === custId);
        const inpPrice = parseFloat(document.getElementById('newOrderPriceInput').value);
        const psz = parseInt(document.getElementById('newOrderPackSelect')?.value, 10) || packOptionsOf(p)[0].size;
        const optNew = optionOf(p, psz);
        const platNew = document.getElementById('newOrderPlatformSelect').value;
        const now = new Date();
        await db.collection('guven3d_siparisler').add({
            date: now.toISOString(),
            dateDisplay: `${now.getDate()} ${now.toLocaleString('tr-TR', { month: 'short' })} ${now.getHours()}:${String(now.getMinutes()).padStart(2,'0')}`,
            productId: p.id,
            productName: p.name,
            image: (p.images && p.images.length) ? p.images[0] : (p.image || ""),
            customerId: custId,
            customerName: custObj ? custObj.name : "Elden / Kayıtsız",
            platform: document.getElementById('newOrderPlatformSelect').value,
            commissionRate: document.getElementById('newOrderPlatformSelect').value === 'Dolap' ? dolapCommissionRate : 0,
            dolapKargo: document.getElementById('newOrderPlatformSelect').value === 'Dolap' ? dolapKargoRate : 0,
            dolapKoli: document.getElementById('newOrderPlatformSelect').value === 'Dolap' ? dolapKoliRate : 0,
            cost: Number((pieceCostOf(p) * psz).toFixed(2)),
            packSize: psz,
            sellPrice: !isNaN(inpPrice) ? inpPrice : Number(platNew === 'Dolap' ? optNew.dolapPrice : optNew.price),
            status: "Beklemede"
        });
        showToast("Sipariş Beklemede listesine eklendi!");
        document.getElementById('newOrderPriceInput').value = '';
    });

    document.getElementById('addMaterialBtn')?.addEventListener('click', async () => {
        const b = document.getElementById('newMatBrand').value.trim(), t = document.getElementById('newMatType').value, c = document.getElementById('newMatColor').value.trim();
        if (!b || !c) return showToast("Marka ve Renk girin!", "error");
        const s = document.getElementById('newMatSeries').value.trim();
        const name = [b, s, t, c].filter(Boolean).join(' ');
        const keyOf = x => [x.brand, x.series, x.type, x.color].map(v => String(v || '').trim().toLowerCase()).join('|');
        const existing = materials.find(m => keyOf(m) === keyOf({ brand: b, series: s, type: t, color: c }));
        const stockIn = parseFloat(document.getElementById('newMatStock').value) || 1000;
        if (existing) {
            if (!confirm(`"${existing.name}" zaten kayıtlı (mevcut stok ${Number(existing.stock)}g). ${stockIn}g stoğa eklensin mi?`)) return;
            await db.collection('guven3d_filamentler').doc(existing.id).update({ stock: Number(existing.stock) + stockIn });
            logStock(existing.id, existing.name, 'giriş', stockIn);
            showToast("Mevcut filamentin stoğuna eklendi!");
            return;
        }
        const ref = await db.collection('guven3d_filamentler').add({ brand: b, series: s, type: t, color: c, name, stock: stockIn, dateAdded: new Date().toISOString(), price: parseFloat(document.getElementById('newMatPrice').value) || 650 });
        logStock(ref.id, name, 'giriş', stockIn);

        showToast("Filament eklendi!");
    });

    document.getElementById('addConsumableBtn')?.addEventListener('click', async () => {
        const n = document.getElementById('newConsName').value.trim(), u = document.getElementById('newConsUnit').value, s = parseFloat(document.getElementById('newConsStock').value) || 0, p = parseFloat(document.getElementById('newConsPrice').value) || 0;
        if (!n || s <= 0) return showToast("Ad ve miktar girin!", "error");
        await db.collection('guven3d_sarf').add({ name: n, unit: u, stock: s, unitPrice: (p / s) });
        showToast("Sarf malzemesi eklendi!");
    });

    document.getElementById('addCustomerBtn')?.addEventListener('click', async () => {
        const name = document.getElementById('newCustName').value.trim();
        if (!name) return;
        await db.collection('guven3d_musteriler').add({ name, nick: document.getElementById('newCustNick').value.trim(), phone: document.getElementById('newCustPhone').value.trim(), platform: document.getElementById('newCustPlatform').value });
        showToast("Müşteri eklendi!");
        document.getElementById('newCustName').value = ''; document.getElementById('newCustNick').value = ''; document.getElementById('newCustPhone').value = '';
    });

    document.getElementById('saveSettingsBtn')?.addEventListener('click', () => {
        settings.hourlyRate = parseFloat(document.getElementById('settingHourlyRate').value) || 5;
        calculateCurrentRecipeCost();
        showToast("Ayarlar kaydedildi!");
    });

    document.getElementById('vitrinSearchInput')?.addEventListener('input', renderVitrin);
    document.getElementById('vitrinCategoryFilter')?.addEventListener('change', renderVitrin);
    document.getElementById('filterMatBrand')?.addEventListener('change', renderMaterials);
    document.getElementById('filterMatColor')?.addEventListener('change', renderMaterials);
    document.getElementById('filterMatSeries')?.addEventListener('change', renderMaterials);

    initApp();
});
// === DOSYA TAMAMLANDI ===
