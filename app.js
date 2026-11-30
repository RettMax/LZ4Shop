import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { getFirestore, collection, getDocs, doc, getDoc, setDoc, serverTimestamp, query, where, onSnapshot } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

import { firebaseConfig } from "./firebase-config.js";

const PAGE_SIZE = 8;
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

let products = [];
let categories = [];
let activeCategory = "all";
let currentPage = 1;
let cart = [];
let currentUser = null;
let batchSettings = null;
let selectedProduct = null;
let lastOrder = null;
let unsubscribeCart = null;

const $ = id => document.getElementById(id);
const money = value => new Intl.NumberFormat("de-DE",{style:"currency",currency:"EUR"}).format(Number(value)||0);
const safe = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const dateText = value => {
  if (!value) return "Noch nicht festgelegt";
  const date = value.toDate ? value.toDate() : new Date(value);
  return Number.isNaN(date.getTime()) ? "Noch nicht festgelegt" : new Intl.DateTimeFormat("de-DE",{dateStyle:"long"}).format(date);
};

function showNotice(message) { $("notice").textContent = message; $("notice").classList.remove("hidden"); }

function cleanCartItems(items) {
  if (!Array.isArray(items)) return [];
  return items.filter(x => x && typeof x.productId === "string" && typeof x.size === "string")
    .map(x => ({
      productId: x.productId,
      name: String(x.name || "Produkt"),
      price: Math.max(0, Number(x.price) || 0),
      size: x.size,
      quantity: Math.max(1, Math.min(99, Math.floor(Number(x.quantity) || 1)))
    }));
}

function startCartSync(user) {
  if (unsubscribeCart) unsubscribeCart();
  const cartRef = doc(db, "carts", user.uid);
  unsubscribeCart = onSnapshot(cartRef, snapshot => {
    cart = snapshot.exists() ? cleanCartItems(snapshot.data().items) : [];
    updateCart();
  }, error => {
    console.error("Warenkorb-Synchronisierung fehlgeschlagen:", error);
    showNotice("Dein gespeicherter Warenkorb konnte nicht geladen werden. Bitte prüfe die Firestore-Regeln.");
  });
}

async function persistCart() {
  if (!currentUser) return;
  try {
    await setDoc(doc(db, "carts", currentUser.uid), {
      items: cleanCartItems(cart),
      updatedAt: serverTimestamp()
    });
  } catch (error) {
    console.error("Warenkorb konnte nicht gespeichert werden:", error);
    showNotice("Deine Warenkorbänderung konnte nicht gespeichert werden. Bitte prüfe die Firestore-Regeln.");
  }
}

async function loadShopData() {
  try {
    const [productSnap, categorySnap, settingsSnap] = await Promise.all([
      getDocs(query(collection(db,"products"), where("active","==",true))),
      getDocs(query(collection(db,"categories"), where("active","==",true))),
      getDoc(doc(db,"settings","shop"))
    ]);
    products = productSnap.docs.map(d => ({id:d.id,...d.data()}));
    categories = categorySnap.docs.map(d => ({id:d.id,...d.data()})).sort((a,b)=>(a.sortOrder||0)-(b.sortOrder||0));
    batchSettings = settingsSnap.exists() ? settingsSnap.data() : {};
    renderCategories(); renderProducts(); renderBatch();
    if (!products.length) showNotice("Der Shop ist eingerichtet, aber es sind noch keine aktiven Produkte in Firestore hinterlegt.");
  } catch (error) {
    console.error(error);
    showNotice("Die Shop-Daten konnten nicht geladen werden. Prüfe deine Firebase-Konfiguration und die Firestore-Regeln.");
    $("product-grid").innerHTML = '<div class="empty-state">Keine Verbindung zur Produktdatenbank.</div>';
  }
}

function renderBatch() {
  const title = batchSettings?.title || "Nächste Sammelbestellung";
  const deadline = dateText(batchSettings?.orderDeadline);
  const delivery = dateText(batchSettings?.estimatedDelivery);
  $("batch-title").textContent = title;
  $("batch-deadline").textContent = `Bestellschluss: ${deadline}`;
  $("cart-batch-title").textContent = title;
  $("cart-batch-date").textContent = `Bestellschluss: ${deadline} · Voraussichtlicher Eingang: ${delivery}`;
  if (batchSettings?.isOpen === false) showNotice("Aktuell ist keine Sammelbestellung geöffnet. Bestellungen sind momentan nicht möglich.");
}

function renderCategories() {
  const nav = $("categories");
  nav.innerHTML = `<button class="category ${activeCategory==="all"?"active":""}" data-category="all">Alle Produkte</button>` +
    categories.map(c => `<button class="category ${activeCategory===c.id?"active":""}" data-category="${safe(c.id)}">${safe(c.name)}</button>`).join("");
  nav.querySelectorAll("button").forEach(button => button.addEventListener("click", () => {
    activeCategory = button.dataset.category; currentPage = 1; renderCategories(); renderProducts();
  }));
}

function filteredProducts() {
  const term = $("search").value.trim().toLowerCase();
  return products.filter(p => (activeCategory==="all" || p.categoryId===activeCategory) &&
    (!term || `${p.name||""} ${p.description||""}`.toLowerCase().includes(term)));
}

function renderProducts() {
  const list = filteredProducts();
  const pageCount = Math.max(1,Math.ceil(list.length/PAGE_SIZE));
  currentPage = Math.min(currentPage,pageCount);
  const visible = list.slice((currentPage-1)*PAGE_SIZE,currentPage*PAGE_SIZE);
  $("product-grid").innerHTML = visible.length ? visible.map(p => `
    <article class="product-card" data-id="${safe(p.id)}" tabindex="0" role="button" aria-label="Details zu ${safe(p.name)}">
      <div class="product-image">${p.imageUrl ? `<img src="${safe(p.imageUrl)}" alt="${safe(p.name)}" loading="lazy">` : `<span class="product-placeholder">${safe((p.name||"V").slice(0,1).toUpperCase())}</span>`}</div>
      <div class="product-info"><span class="product-category">${safe(categoryName(p.categoryId))}</span>
      <h3 class="product-name">${safe(p.name)}</h3><p class="product-description">${safe(p.description||"")}</p>
      <div class="product-bottom"><strong class="price">${money(p.price)}</strong><span class="details-link">Details ansehen →</span></div></div>
    </article>`).join("") : '<div class="empty-state">Keine passenden Produkte gefunden.</div>';
  $("product-grid").querySelectorAll(".product-card").forEach(card => {
    const open = () => openProduct(card.dataset.id);
    card.addEventListener("click",open); card.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();open();}});
  });
  $("page-indicator").textContent = `Seite ${currentPage} von ${pageCount}`;
  $("prev-page").disabled = currentPage<=1; $("next-page").disabled = currentPage>=pageCount;
}
function categoryName(id) { return categories.find(c=>c.id===id)?.name || "Allgemein"; }

function openProduct(id) {
  selectedProduct = products.find(p=>p.id===id); if (!selectedProduct) return;
  const p = selectedProduct;
  const sizes = Array.isArray(p.sizes) ? p.sizes : [];
  $("product-detail").innerHTML = `
    <div class="detail-image">${p.imageUrl?`<img src="${safe(p.imageUrl)}" alt="${safe(p.name)}">`:`<span class="product-placeholder">${safe((p.name||"V")[0])}</span>`}</div>
    <span class="product-category">${safe(categoryName(p.categoryId))}</span><h2 class="detail-title">${safe(p.name)}</h2>
    <p class="detail-description">${safe(p.description||"")}</p><div class="detail-price">${money(p.price)}</div>
    <div class="product-options"><label>Größe<select id="chosen-size">${(sizes.length?sizes:["Einheitsgröße"]).map(s=>`<option value="${safe(s)}">${safe(s)}</option>`).join("")}</select></label>
    <label>Anzahl<input id="chosen-qty" type="number" min="1" max="99" value="1"></label></div>
    <button id="add-to-cart" class="button button-dark full-width">In den Warenkorb legen</button>`;
  $("product-dialog").showModal();
  $("add-to-cart").addEventListener("click",()=>{
    if (!currentUser) { $("product-dialog").close(); $("login-dialog").showModal(); return; }
    const size=$("chosen-size").value, qty=Math.max(1,Math.min(99,Number($("chosen-qty").value)||1));
    const existing=cart.find(x=>x.productId===p.id&&x.size===size);
    if(existing) existing.quantity+=qty; else cart.push({productId:p.id,name:p.name,price:Number(p.price)||0,size,quantity:qty});
    updateCart(); void persistCart(); $("product-dialog").close();
  });
}

function updateCart() {
  $("cart-count").textContent = cart.reduce((n,x)=>n+x.quantity,0);
  $("cart-total").textContent = money(cart.reduce((n,x)=>n+x.price*x.quantity,0));
  $("cart-items").innerHTML = cart.length ? cart.map((x,i)=>`
    <div class="cart-line"><div><strong>${safe(x.name)}</strong><small>Größe: ${safe(x.size)} · ${money(x.price)} pro Stück</small></div>
    <div class="cart-line-actions"><button data-minus="${i}" aria-label="Menge verringern">−</button><strong>${x.quantity}</strong><button data-plus="${i}" aria-label="Menge erhöhen">+</button><button data-remove="${i}" aria-label="Entfernen">×</button></div></div>`).join("") : '<p class="muted">Dein Warenkorb ist noch leer.</p>';
  $("cart-items").querySelectorAll("[data-minus]").forEach(b=>b.onclick=()=>{cart[Number(b.dataset.minus)].quantity--;if(cart[Number(b.dataset.minus)].quantity<=0)cart.splice(Number(b.dataset.minus),1);updateCart();void persistCart();});
  $("cart-items").querySelectorAll("[data-plus]").forEach(b=>b.onclick=()=>{cart[Number(b.dataset.plus)].quantity++;updateCart();void persistCart();});
  $("cart-items").querySelectorAll("[data-remove]").forEach(b=>b.onclick=()=>{cart.splice(Number(b.dataset.remove),1);updateCart();void persistCart();});
  $("place-order").disabled = !cart.length || !currentUser || batchSettings?.isOpen===false;
}

function formatOrderDate(value) {
  if (!value) return "Datum wird geladen";
  const date = value.toDate ? value.toDate() : new Date(value);
  return Number.isNaN(date.getTime()) ? "Datum unbekannt" : new Intl.DateTimeFormat("de-DE",{dateStyle:"medium",timeStyle:"short"}).format(date);
}

function orderStatusLabel(value) {
  const labels = {
    eingegangen: "Eingegangen",
    in_bearbeitung: "In Bearbeitung",
    bezahlt: "Bezahlt",
    versendet: "Versendet",
    abgeschlossen: "Abgeschlossen",
    storniert: "Storniert",
    offen: "Offen",
    bestaetigt: "Bestätigt"
  };
  return labels[String(value || "").toLowerCase()] || String(value || "Unbekannt");
}

async function loadMyOrders() {
  const list = $("orders-list");
  if (!currentUser) {
    list.innerHTML = '<div class="empty-state">Bitte melde dich an, um deine Bestellungen zu sehen.</div>';
    return;
  }
  list.innerHTML = '<div class="loading">Bestellungen werden geladen …</div>';
  try {
    const snapshot = await getDocs(query(collection(db,"orders"), where("userId","==",currentUser.uid)));
    const orders = snapshot.docs.map(d => ({id:d.id,...d.data()}))
      .sort((a,b) => {
        const at = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
        const bt = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
        return bt-at;
      });
    if (!orders.length) {
      list.innerHTML = '<div class="empty-state">Du hast bisher noch keine Bestellungen aufgegeben.</div>';
      return;
    }
    list.innerHTML = orders.map(order => {
      const items = Array.isArray(order.items) ? order.items : [];
      const itemMarkup = items.map(item => `
        <div class="order-item">
          <span><strong>${safe(item.name || "Produkt")}</strong><small>Größe: ${safe(item.size || "—")} · ${Math.max(1,Number(item.quantity)||1)} × ${money(item.price)}</small></span>
          <strong>${money((Number(item.price)||0)*(Number(item.quantity)||1))}</strong>
        </div>`).join("");
      return `
        <article class="order-card">
          <div class="order-card-head">
            <div><span class="eyebrow">BESTELLUNG</span><h3>${safe(order.orderNumber || order.id)}</h3><small>${formatOrderDate(order.createdAt)}</small></div>
            <div class="order-total"><span>Gesamt</span><strong>${money(order.total)}</strong></div>
          </div>
          <div class="order-statuses">
            <span class="status-chip">Status: ${safe(orderStatusLabel(order.status))}</span>
            <span class="status-chip ${String(order.paymentStatus).toLowerCase()==="bezahlt"?"status-paid":"status-pending"}">Zahlung: ${safe(orderStatusLabel(order.paymentStatus))}</span>
          </div>
          <div class="order-items">${itemMarkup || '<p class="muted">Keine Artikeldetails vorhanden.</p>'}</div>
          <div class="order-id">Interne Bestell-ID: <span>${safe(order.id)}</span></div>
        </article>`;
    }).join("");
  } catch (error) {
    console.error("Bestellungen konnten nicht geladen werden:",error);
    list.innerHTML = '<div class="notice">Deine Bestellungen konnten nicht geladen werden. Bitte prüfe die Firestore-Regeln.</div>';
  }
}

function showShopView() {
  $("shop-section").classList.remove("hidden");
  $("orders-section").classList.add("hidden");
  $("shop-tab").classList.add("active");
  $("orders-tab").classList.remove("active");
}

async function showOrdersView() {
  $("shop-section").classList.add("hidden");
  $("orders-section").classList.remove("hidden");
  $("shop-tab").classList.remove("active");
  $("orders-tab").classList.add("active");
  await loadMyOrders();
}

function showPaymentScreen(order) {
  const dialog = $("cart-dialog");
  const cartView = $("cart-view");
  const paymentView = $("payment-view");

  // Sicherstellen, dass der Zahlungsbereich sichtbar und der Dialog geöffnet ist.
  cartView.classList.add("hidden");
  paymentView.classList.remove("hidden");

  $("payment-total").textContent = money(order.total);
  $("payment-email").textContent = order.paypalEmail || "PayPal-Adresse noch nicht hinterlegt";
  $("payment-order-number").textContent = order.orderNumber;
  $("payment-email-copy").disabled = !order.paypalEmail;
  $("payment-warning").classList.toggle("hidden", !!order.paypalEmail);
  $("cart-dialog-title").textContent = "Bestellung gespeichert";
  $("cart-dialog-eyebrow").textContent = "ZAHLUNG";

  if (!dialog.open) dialog.showModal();
  console.info("Zahlungsbildschirm angezeigt", order.orderNumber);
}

async function copyText(value, button, successText) {
  if (!value) return;
  try {
    await navigator.clipboard.writeText(value);
    const old = button.textContent;
    button.textContent = successText;
    setTimeout(() => button.textContent = old, 1600);
  } catch {
    alert("Kopieren ist in diesem Browser nicht verfügbar. Bitte markiere den Text und kopiere ihn manuell.");
  }
}

async function submitOrder() {
  $("order-message").textContent="";
  if (!currentUser) { $("cart-dialog").close(); $("login-dialog").showModal(); return; }
  if (!cart.length) return;
  if (batchSettings?.isOpen===false) { $("order-message").textContent="Die Sammelbestellung ist derzeit geschlossen."; return; }
  $("place-order").disabled=true; $("place-order").textContent="Wird übermittelt …";
  try {
    const total = cart.reduce((n,x)=>n+x.price*x.quantity,0);
    const orderRef = doc(collection(db,"orders"));
    const orderNumber = `VS-${orderRef.id.toUpperCase()}`;
    const order = {
      orderNumber, userId:currentUser.uid, userEmail:currentUser.email,
      items:cart.map(x=>({...x})), total, currency:"EUR",
      status:"eingegangen", paymentStatus:"offen",
      batchId:batchSettings?.batchId||null, batchTitle:batchSettings?.title||"Sammelbestellung",
      createdAt:serverTimestamp()
    };
    await setDoc(orderRef, order);
    lastOrder = { ...order, paypalEmail: batchSettings?.paypalEmail || "" };
    cart=[]; updateCart();
    await persistCart();
    showPaymentScreen(lastOrder);
  } catch(error) {
    console.error(error); $("order-message").textContent="Die Bestellung konnte nicht gespeichert werden. Bitte versuche es erneut.";
    $("place-order").disabled=false; $("place-order").textContent="Bestellung verbindlich absenden";
  }
}

$("search").addEventListener("input",()=>{currentPage=1;renderProducts();});
$("prev-page").onclick=()=>{currentPage--;renderProducts();};
$("next-page").onclick=()=>{currentPage++;renderProducts();};
$("login-open").onclick=()=>$("login-dialog").showModal();
$("shop-tab").onclick=showShopView;
$("orders-tab").onclick=showOrdersView;
$("orders-refresh").onclick=loadMyOrders;
$("cart-open").onclick=()=>{
  $("cart-view").classList.remove("hidden");
  $("payment-view").classList.add("hidden");
  $("cart-dialog-eyebrow").textContent="DEINE AUSWAHL";
  $("cart-dialog-title").textContent="Warenkorb";
  $("order-message").textContent="";
  $("cart-dialog").showModal(); updateCart();
};
$("place-order").onclick=submitOrder;
$("payment-email-copy").onclick=()=>copyText(lastOrder?.paypalEmail,$("payment-email-copy"),"Kopiert");
$("payment-order-copy").onclick=()=>copyText(lastOrder?.orderNumber,$("payment-order-copy"),"Kopiert");
$("payment-done").onclick=()=>{$("cart-dialog").close();$("cart-view").classList.remove("hidden");$("payment-view").classList.add("hidden");};
$("login-form").addEventListener("submit",async e=>{
  e.preventDefault(); $("login-error").textContent="";
  try { await signInWithEmailAndPassword(auth,$("login-email").value,$("login-password").value); $("login-dialog").close(); }
  catch(err) { $("login-error").textContent="Anmeldung fehlgeschlagen. Prüfe E-Mail und Passwort."; }
});
$("logout").onclick=()=>signOut(auth);

onAuthStateChanged(auth, async user => {
  if (unsubscribeCart) {
    unsubscribeCart();
    unsubscribeCart = null;
  }
  currentUser = user;
  cart = [];
  $("login-open").classList.toggle("hidden", !!user);
  $("member-tabs").classList.toggle("hidden", !user);
  showShopView();
  $("logout").classList.toggle("hidden", !user);
  $("user-label").textContent = user ? user.email : "";
  updateCart();
  if (user) {
    startCartSync(user);
    await loadShopData();
  } else {
    products = [];
    categories = [];
    $("product-grid").innerHTML = '<div class="empty-state">Bitte melde dich an, um den Shop zu nutzen.</div>';
    $("batch-title").textContent = "Mitgliederbereich";
    $("batch-deadline").textContent = "Bitte anmelden";
  }
});
