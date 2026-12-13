import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut, sendSignInLinkToEmail, isSignInWithEmailLink, signInWithEmailLink, updatePassword } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { getFirestore, collection, getDocs, doc, getDoc, setDoc, addDoc, serverTimestamp, query, where, onSnapshot, updateDoc, writeBatch } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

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
let detailImageIndex = 0;
let lastOrder = null;
let unsubscribeCart = null;
let adminPermissions = {manageProducts:false,createProducts:false,viewOrders:false,manageOrders:false,manageUsers:false};
let selectedAdminOrders = new Set();
let activeAdminPanel = "";

const $ = id => document.getElementById(id);
const money = value => new Intl.NumberFormat("de-DE",{style:"currency",currency:"EUR"}).format(Number(value)||0);
const safe = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const dateText = value => {
  if (!value) return "Noch nicht festgelegt";
  const date = value.toDate ? value.toDate() : new Date(value);
  return Number.isNaN(date.getTime()) ? "Noch nicht festgelegt" : new Intl.DateTimeFormat("de-DE",{dateStyle:"long"}).format(date);
};

function hasAdminPermission(permission) { return adminPermissions[permission] === true; }

function renderAdminTabs(preferredPanel) {
  const available = [];
  if (hasAdminPermission("createProducts") || hasAdminPermission("manageProducts")) available.push("products");
  if (hasAdminPermission("viewOrders") || hasAdminPermission("manageOrders")) available.push("orders");
  if (hasAdminPermission("manageUsers")) available.push("users");
  document.querySelectorAll("[data-admin-tab]").forEach(button => {
    button.classList.toggle("hidden", !available.includes(button.dataset.adminTab));
  });
  if (preferredPanel && available.includes(preferredPanel)) activeAdminPanel = preferredPanel;
  if (!available.includes(activeAdminPanel)) activeAdminPanel = available[0] || "";
  document.querySelectorAll("[data-admin-tab]").forEach(button => {
    button.classList.toggle("active", button.dataset.adminTab === activeAdminPanel);
  });
  $("admin-products-tab-panel").classList.toggle("hidden", activeAdminPanel !== "products" || !available.includes("products"));
  $("admin-orders-tab-panel").classList.toggle("hidden", activeAdminPanel !== "orders" || !available.includes("orders"));
  $("admin-users-tab-panel").classList.toggle("hidden", activeAdminPanel !== "users" || !available.includes("users"));
}

async function loadAdminPermissions(user) {
  adminPermissions = {manageProducts:false,createProducts:false,viewOrders:false,manageOrders:false,manageUsers:false};
  if (!user) return;
  try {
    const snap = await getDoc(doc(db,"admins",user.uid));
    if (snap.exists()) {
      const data = snap.data();
      adminPermissions = {
        manageProducts: data.manageProducts === true,
        createProducts: data.createProducts === true,
        viewOrders: data.viewOrders === true,
        manageOrders: data.manageOrders === true,
        manageUsers: data.manageUsers === true
      };
    }
  } catch (error) {
    console.error("Adminberechtigungen konnten nicht geladen werden:",error);
  }
  renderAdminTabs();
  const canSeeAdmin = Object.values(adminPermissions).some(Boolean);
  $("admin-tab").classList.toggle("hidden",!canSeeAdmin);
  $("admin-section").classList.add("hidden");
}

function showNotice(message) { $("notice").textContent = message; $("notice").classList.remove("hidden"); }

function cleanCartItems(items) {
  if (!Array.isArray(items)) return [];
  return items.filter(x => x && typeof x.productId === "string" && typeof x.size === "string")
    .map(x => ({
      productId: x.productId,
      name: String(x.name || "Produkt"),
      price: Math.max(0, Number(x.price) || 0),
      size: x.size,
      options: x.options && typeof x.options === "object" ? x.options : {},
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
  const images = Array.isArray(p.images) && p.images.length ? p.images : (p.imageUrl ? [p.imageUrl] : []);
  const customOptions = Array.isArray(p.customOptions) ? p.customOptions : [];
  detailImageIndex = 0;
  $("product-detail").innerHTML = `
    <div class="detail-image product-gallery">${images.length?`<img id="detail-product-image" src="${safe(images[0])}" alt="${safe(p.name)}">`:`<span class="product-placeholder">${safe((p.name||"V")[0])}</span>`}${images.length>1?`<button type="button" class="gallery-arrow gallery-prev" id="gallery-prev">‹</button><button type="button" class="gallery-arrow gallery-next" id="gallery-next">›</button><span class="gallery-count" id="gallery-count">1 / ${images.length}</span>`:""}</div>
    <span class="product-category">${safe(categoryName(p.categoryId))}</span><h2 class="detail-title">${safe(p.name)}</h2>
    <p class="detail-description">${safe(p.description||"")}</p><div class="detail-price">${money(p.price)}</div>
    <div class="product-options"><label>Größe<select id="chosen-size">${(sizes.length?sizes:["Einheitsgröße"]).map(s=>`<option value="${safe(s)}">${safe(s)}</option>`).join("")}</select></label>
    ${customOptions.map((option,i)=>`<label>${safe(option.name)}<select data-custom-option="${i}">${(option.values||[]).map(v=>`<option value="${safe(v)}">${safe(v)}</option>`).join("")}</select></label>`).join("")}
    <label>Anzahl<input id="chosen-qty" type="number" min="1" max="99" value="1"></label></div>
    <button id="add-to-cart" class="button button-dark full-width">In den Warenkorb legen</button>`;
  if(images.length>1){const move=step=>{detailImageIndex=(detailImageIndex+step+images.length)%images.length;$("detail-product-image").src=images[detailImageIndex];$("gallery-count").textContent=`${detailImageIndex+1} / ${images.length}`;};$("gallery-prev").onclick=()=>move(-1);$("gallery-next").onclick=()=>move(1);}
  $("product-dialog").showModal();
  $("add-to-cart").addEventListener("click",()=>{
    if (!currentUser) { $("product-dialog").close(); $("login-dialog").showModal(); return; }
    const size=$("chosen-size").value, qty=Math.max(1,Math.min(99,Number($("chosen-qty").value)||1));
    const options={};$("product-detail").querySelectorAll("[data-custom-option]").forEach(el=>{options[customOptions[Number(el.dataset.customOption)].name]=el.value;});
    const existing=cart.find(x=>x.productId===p.id&&x.size===size&&JSON.stringify(x.options||{})===JSON.stringify(options));
    if(existing) existing.quantity+=qty; else cart.push({productId:p.id,name:p.name,price:Number(p.price)||0,size,options,quantity:qty});
    updateCart(); void persistCart(); $("product-dialog").close();
  });
}

function updateCart() {
  $("cart-count").textContent = cart.reduce((n,x)=>n+x.quantity,0);
  $("cart-total").textContent = money(cart.reduce((n,x)=>n+x.price*x.quantity,0));
  $("cart-items").innerHTML = cart.length ? cart.map((x,i)=>`
    <div class="cart-line"><div><strong>${safe(x.name)}</strong><small>Größe: ${safe(x.size)}${Object.entries(x.options||{}).map(([k,v])=>` · ${safe(k)}: ${safe(v)}`).join("")} · ${money(x.price)} pro Stück</small></div>
    <div class="cart-line-actions"><button data-minus="${i}" aria-label="Menge verringern">−</button><strong>${x.quantity}</strong><button data-plus="${i}" aria-label="Menge erhöhen">+</button><button data-remove="${i}" aria-label="Entfernen">×</button></div></div>`).join("") : '<p class="muted">Dein Warenkorb ist noch leer.</p>';
  $("cart-items").querySelectorAll("[data-minus]").forEach(b=>b.onclick=()=>{cart[Number(b.dataset.minus)].quantity--;if(cart[Number(b.dataset.minus)].quantity<=0)cart.splice(Number(b.dataset.minus),1);updateCart();void persistCart();});
  $("cart-items").querySelectorAll("[data-plus]").forEach(b=>b.onclick=()=>{cart[Number(b.dataset.plus)].quantity++;updateCart();void persistCart();});
  $("cart-items").querySelectorAll("[data-remove]").forEach(b=>b.onclick=()=>{cart.splice(Number(b.dataset.remove),1);updateCart();void persistCart();});
  $("place-order").disabled = !cart.length || !currentUser || batchSettings?.isOpen===false;
}

async function createAdminProduct(event) {
  event.preventDefault();
  if(!hasAdminPermission("createProducts")) return;
  const form=$("create-product-form"), button=$("create-product-submit"), files=[...$("new-product-images").files];
  if(!files.length || files.length>10){showNotice("Bitte 1 bis 10 Produktbilder auswählen.");return;}
  if(files.some(f=>!["image/jpeg","image/png","image/webp"].includes(f.type)||f.size>10*1024*1024)){showNotice("Erlaubt sind JPG, PNG oder WebP bis jeweils 10 MB.");return;}
  button.disabled=true;button.textContent="Bilder werden hochgeladen …";
  try{
    const images=[];
    for(const file of files){const data=new FormData();data.append("file",file);data.append("upload_preset","lz4_products");const response=await fetch("https://api.cloudinary.com/v1_1/vuufugfy/image/upload",{method:"POST",body:data});const result=await response.json();if(!response.ok)throw new Error(result.error?.message||"Cloudinary Upload fehlgeschlagen");images.push(result.secure_url);}
    const sizes=$("new-product-sizes").value.split(",").map(x=>x.trim()).filter(Boolean);
    const customOptions=$("new-product-options").value.split("\n").map(line=>{const i=line.indexOf(":");if(i<1)return null;const name=line.slice(0,i).trim(),values=line.slice(i+1).split(",").map(x=>x.trim()).filter(Boolean);return name&&values.length?{name,values}:null;}).filter(Boolean);
    await addDoc(collection(db,"products"),{name:$("new-product-name").value.trim(),description:$("new-product-description").value.trim(),price:Number($("new-product-price").value),categoryId:$("new-product-category").value||"",sizes:sizes.length?sizes:["Einheitsgröße"],customOptions,images,imageUrl:images[0],active:$("new-product-active").checked,createdAt:serverTimestamp(),createdBy:currentUser.uid});
    form.reset();$("new-product-active").checked=true;await loadShopData();await loadAdminData();showNotice("Produkt erfolgreich erstellt.");
  }catch(error){console.error(error);showNotice("Produkt konnte nicht erstellt werden: "+error.message);}
  finally{button.disabled=false;button.textContent="Produkt erstellen";}
}

function showAdminView() {
  $("shop-section").classList.add("hidden");
  $("orders-section").classList.add("hidden");
  $("admin-section").classList.remove("hidden");
  $("shop-tab").classList.remove("active");
  $("orders-tab").classList.remove("active");
  $("admin-tab").classList.add("active");
  renderAdminTabs();
  loadAdminData();
}

document.querySelectorAll("[data-admin-tab]").forEach(button => button.addEventListener("click", () => {
  renderAdminTabs(button.dataset.adminTab);
}));

async function loadAdminData() {
  const productArea = $("admin-products");
  const orderArea = $("admin-orders");
  const canCreateProducts = hasAdminPermission("createProducts");
  const canManageProducts = hasAdminPermission("manageProducts");
  const canViewOrders = hasAdminPermission("viewOrders") || hasAdminPermission("manageOrders");
  const canManageOrders = hasAdminPermission("manageOrders");
  $("admin-products-tab-panel").classList.toggle("hidden", !(canCreateProducts || canManageProducts));
  $("admin-orders-tab-panel").classList.toggle("hidden", !canViewOrders);
  $("admin-users-tab-panel").classList.toggle("hidden", !hasAdminPermission("manageUsers"));
  $("admin-bulk-toolbar").classList.toggle("hidden", !canManageOrders);
  renderAdminTabs();
  if (hasAdminPermission("manageProducts") || hasAdminPermission("createProducts")) {
    $("admin-create-product-panel").classList.toggle("hidden",!hasAdminPermission("createProducts"));
    $("admin-product-list-panel").classList.toggle("hidden",!hasAdminPermission("manageProducts"));
    if (hasAdminPermission("manageProducts")) {
    try {
      const snap = await getDocs(collection(db,"products"));
      const allProducts = snap.docs.map(d=>({id:d.id,...d.data()}));
      productArea.innerHTML = allProducts.length ? allProducts.map(p=>`
        <div class="admin-row">
          <div><strong>${safe(p.name || p.id)}</strong><small>${safe(p.id)} · ${p.active===true?"Online":"Offline"}</small></div>
          <label class="toggle-label"><input type="checkbox" data-product-toggle="${safe(p.id)}" ${p.active===true?"checked":""}> <span>${p.active===true?"Online":"Offline"}</span></label>
        </div>`).join("") : '<p class="muted">Keine Produkte vorhanden.</p>';
      productArea.querySelectorAll("[data-product-toggle]").forEach(input=>input.addEventListener("change",async()=>{
        input.disabled=true;
        try {
          await updateDoc(doc(db,"products",input.dataset.productToggle),{active:input.checked});
          const label=input.parentElement.querySelector("span");
          label.textContent=input.checked?"Online":"Offline";
          await loadShopData();
        } catch(error) {
          console.error(error); input.checked=!input.checked;
          showNotice("Produktstatus konnte nicht geändert werden. Prüfe die Firestore-Regeln.");
        } finally { input.disabled=false; }
      }));
    } catch(error) { console.error(error); productArea.innerHTML='<p class="notice">Produkte konnten nicht geladen werden.</p>'; }
    }
  } else {
    $("admin-product-panel").classList.add("hidden");
  }
  if (canViewOrders) {
    try {
      const snap=await getDocs(collection(db,"orders"));
      const orders=snap.docs.map(d=>({id:d.id,...d.data()})).sort((x,y)=>(y.createdAt?.toMillis?.()||0)-(x.createdAt?.toMillis?.()||0));
      orderArea.innerHTML=orders.length?orders.map(o=>`
        <article class="admin-order">
          ${hasAdminPermission("manageOrders")?`<label class="admin-order-select"><input type="checkbox" data-admin-order="${safe(o.id)}" ${selectedAdminOrders.has(o.id)?"checked":""}></label>`:""}
          <div class="admin-order-main">
            <div class="admin-order-top"><div><strong>${safe(o.orderNumber||o.id)}</strong><small>${safe(o.userName||o.userEmail||"Mitglied unbekannt")} · ${formatOrderDate(o.createdAt)}</small></div><strong>${money(o.total)}</strong></div>
            <div class="admin-order-meta"><span>Status: ${safe(orderStatusLabel(o.status))}</span><span>Zahlung: ${safe(orderStatusLabel(o.paymentStatus))}</span></div>
            <div class="admin-order-items">${(o.items||[]).map(i=>safe(i.name)+" · "+safe(i.size)+(i.options&&Object.keys(i.options).length?" · "+Object.entries(i.options).map(([k,v])=>safe(k)+": "+safe(v)).join(", "):"")+" · "+(Number(i.quantity)||1)+"×").join("<br>")}</div>
          </div>
        </article>`).join(""):'<div class="empty-state">Noch keine Bestellungen vorhanden.</div>';
      orderArea.querySelectorAll("[data-admin-order]").forEach(input=>input.addEventListener("change",()=>{
        if(input.checked) selectedAdminOrders.add(input.dataset.adminOrder); else selectedAdminOrders.delete(input.dataset.adminOrder);
        $("selected-order-count").textContent=String(selectedAdminOrders.size);
        $("bulk-update-orders").disabled=!selectedAdminOrders.size;
      }));
      $("selected-order-count").textContent=String(selectedAdminOrders.size);
      $("bulk-update-orders").disabled=!selectedAdminOrders.size || !hasAdminPermission("manageOrders");
    } catch(error) { console.error(error); orderArea.innerHTML='<p class="notice">Bestellungen konnten nicht geladen werden. Prüfe die Firestore-Regeln.</p>'; }
  } else {
    $("admin-orders-panel").classList.add("hidden");
  }
  renderAdminTabs();
}

async function inviteUser(event) {
  event.preventDefault();
  if (!hasAdminPermission("manageUsers") || !currentUser) return;
  const email=$("invite-user-email").value.trim().toLowerCase();
  const username=$("invite-user-name").value.trim();
  const unit=$("invite-user-unit").value.trim();
  const location=$("invite-user-location").value.trim();
  const button=$("invite-user-submit");
  const message=$("invite-user-message");
  message.textContent=""; button.disabled=true; button.textContent="Einladung wird vorbereitet …";
  try {
    const existing=await getDocs(query(collection(db,"invitations"),where("email","==",email),where("status","==","pending")));
    if(!existing.empty) throw new Error("Für diese E-Mail-Adresse gibt es bereits eine offene Einladung.");
    const inviteRef=doc(collection(db,"invitations"));
    await setDoc(inviteRef,{email,username,unit,location,status:"pending",createdAt:serverTimestamp(),createdBy:currentUser.uid});
    const actionCodeSettings={url:`${window.location.origin}${window.location.pathname}?invite=${encodeURIComponent(inviteRef.id)}`,handleCodeInApp:true};
    await sendSignInLinkToEmail(auth,email,actionCodeSettings);
    window.localStorage.setItem("lz4InviteEmail",email);
    $("invite-user-form").reset();
    message.textContent="Einladung wurde versendet. Der Nutzer kann über den Link seine E-Mail bestätigen und ein Passwort festlegen.";
  } catch(error) {
    console.error("Nutzereinladung fehlgeschlagen:",error);
    message.textContent=error.message || "Einladung konnte nicht versendet werden. Prüfe Firebase Authentication und die Firestore-Regeln.";
  } finally {button.disabled=false;button.textContent="Einladung senden";}
}

async function completeUserInvitation() {
  const inviteId=new URLSearchParams(window.location.search).get("invite");
  if(!inviteId || !isSignInWithEmailLink(auth,window.location.href)) return;
  let email=window.localStorage.getItem("lz4InviteEmail");
  if(!email) email=window.prompt("Bitte gib die E-Mail-Adresse ein, an die die Einladung gesendet wurde:")?.trim().toLowerCase();
  if(!email) { $("invite-setup-message").textContent="Ohne E-Mail-Adresse kann die Einladung nicht bestätigt werden."; $("invite-setup-dialog").showModal(); return; }
  try {
    const credential=await signInWithEmailLink(auth,email,window.location.href);
    window.localStorage.removeItem("lz4InviteEmail");
    const inviteRef=doc(db,"invitations",inviteId);
    const inviteSnap=await getDoc(inviteRef);
    if(!inviteSnap.exists() || inviteSnap.data().status!=="pending" || inviteSnap.data().email!==credential.user.email.toLowerCase()) throw new Error("Die Einladung ist ungültig, bereits verwendet oder gehört zu einer anderen E-Mail-Adresse.");
    window.history.replaceState({},document.title,window.location.pathname);
    $("invite-setup-dialog").showModal();
    $("invite-setup-form").onsubmit=async event=>{
      event.preventDefault();
      const password=$("invite-new-password").value;
      if(password!==$("invite-confirm-password").value) { $("invite-setup-message").textContent="Die Passwörter stimmen nicht überein."; return; }
      try {
        await updatePassword(credential.user,password);
        await updateDoc(inviteRef,{status:"accepted",uid:credential.user.uid,acceptedAt:serverTimestamp()});
        await setDoc(doc(db,"users",credential.user.uid),{username:inviteSnap.data().username,email:credential.user.email,unit:inviteSnap.data().unit,location:inviteSnap.data().location,active:true,invitationId:inviteId,createdAt:serverTimestamp()});
        $("invite-setup-dialog").close();
        $("invite-setup-message").textContent="Konto erfolgreich aktiviert. Du kannst dich ab jetzt mit E-Mail und Passwort anmelden.";
      } catch(error) { console.error(error); $("invite-setup-message").textContent=error.message || "Das Konto konnte nicht aktiviert werden."; }
    };
  } catch(error) {
    console.error("Einladung konnte nicht eingelöst werden:",error);
    $("invite-setup-message").textContent=error.message || "Der Einladungslink ist ungültig oder abgelaufen.";
    $("invite-setup-dialog").showModal();
  }
}

async function updateSelectedOrders() {
  if (!hasAdminPermission("manageOrders") || !selectedAdminOrders.size) return;
  const status=$("bulk-order-status").value;
  const paymentStatus=$("bulk-payment-status").value;
  if (!status && !paymentStatus) {
    showNotice("Bitte wähle mindestens einen Status aus.");
    return;
  }
  const changes={updatedAt:serverTimestamp()};
  if (status) changes.status=status;
  if (paymentStatus) changes.paymentStatus=paymentStatus;
  const ids=[...selectedAdminOrders];
  $("bulk-update-orders").disabled=true;
  try {
    for(let i=0;i<ids.length;i+=450) {
      const batch=writeBatch(db);
      ids.slice(i,i+450).forEach(id=>batch.update(doc(db,"orders",id),changes));
      await batch.commit();
    }
    selectedAdminOrders.clear();
    $("bulk-order-status").value="";
    $("bulk-payment-status").value="";
    await loadAdminData();
    showNotice(`${ids.length} Bestellungen wurden aktualisiert.`);
  } catch(error) {
    console.error(error);
    showNotice("Die Statusänderung ist fehlgeschlagen. Prüfe deine Adminberechtigung und die Firestore-Regeln.");
    await loadAdminData();
  }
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
          <span><strong>${safe(item.name || "Produkt")}</strong><small>Größe: ${safe(item.size || "—")}${item.options&&Object.keys(item.options).length?" · "+Object.entries(item.options).map(([k,v])=>safe(k)+": "+safe(v)).join(", "):""} · ${Math.max(1,Number(item.quantity)||1)} × ${money(item.price)}</small></span>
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
  $("admin-section").classList.add("hidden");
  $("shop-tab").classList.add("active");
  $("orders-tab").classList.remove("active");
  $("admin-tab").classList.remove("active");
}

async function showOrdersView() {
  $("shop-section").classList.add("hidden");
  $("orders-section").classList.remove("hidden");
  $("admin-section").classList.add("hidden");
  $("shop-tab").classList.remove("active");
  $("orders-tab").classList.add("active");
  $("admin-tab").classList.remove("active");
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

async function getMemberUserName(user) {
  try {
    const snap = await getDoc(doc(db, "users", user.uid));
    const name = snap.exists() ? String(snap.data().username || "").trim() : "";
    if (name) return name;
  } catch (error) {
    console.warn("Benutzername konnte nicht geladen werden:", error);
  }
  return user.email ? user.email.split("@")[0] : "Unbekannt";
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
      userName: await getMemberUserName(currentUser),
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
$("admin-tab").onclick=showAdminView;
$("bulk-update-orders").onclick=updateSelectedOrders;
$("create-product-form").addEventListener("submit",createAdminProduct);
$("invite-user-form").addEventListener("submit",inviteUser);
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

void completeUserInvitation();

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
  $("welcome-title").textContent = user
    ? `Willkommen, ${await getMemberUserName(user)}`
    : "Hallo, liebes Löschzug-Mitglied";
  updateCart();
  if (user) {
    await loadAdminPermissions(user);
    startCartSync(user);
    await loadShopData();
    $("new-product-category").innerHTML='<option value="">Allgemein</option>'+categories.map(c=>`<option value="${safe(c.id)}">${safe(c.name)}</option>`).join("");
  } else {
    products = [];
    categories = [];
    $("product-grid").innerHTML = '<div class="empty-state">Bitte melde dich an, um den Shop zu nutzen.</div>';
    $("batch-title").textContent = "Mitgliederbereich";
    $("batch-deadline").textContent = "Bitte anmelden";
  }
});
