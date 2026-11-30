# Vereins-Shop – erste Version

Statischer Shop für GitHub Pages mit Firebase Authentication und Cloud Firestore.

## Enthalten
- Anmeldung mit E-Mail und Passwort
- Produktkategorien aus Firestore
- Produktkarten mit Bild, Beschreibung und Preis
- Produktdetail mit Größen- und Mengenauswahl
- Warenkorb mit Mengenänderung und Gesamtsumme
- Pagination mit maximal 8 Produkten pro Seite
- Sammelbestellungsinformationen aus `settings/shop`
- Bestellungen werden in `orders` gespeichert

## 1. Firebase einrichten
1. In der Firebase Console ein Projekt erstellen.
2. Unter Authentication die Anmeldung mit **E-Mail/Passwort** aktivieren.
3. Vereinsmitglieder in Authentication manuell hinzufügen.
4. Eine Web-App registrieren und die Firebase-Konfiguration kopieren.
5. Cloud Firestore erstellen.
6. Den Inhalt von `firestore.rules` unter Firestore > Regeln veröffentlichen.
7. Die Werte in `app.js` im Objekt `firebaseConfig` ersetzen.

## 2. Firestore-Datenstruktur

### Collection `categories`
Dokument-ID frei wählbar, z. B. `shirts`:
```json
{
  "name": "Shirts",
  "active": true,
  "sortOrder": 1
}
```
Weitere Beispiele: `jackets`, `accessories`, `trousers`.

### Collection `products`
Beispiel-Dokument:
```json
{
  "name": "Vereins-Poloshirt",
  "description": "Schwarzes Poloshirt mit Vereinslogo.",
  "categoryId": "shirts",
  "price": 25,
  "sizes": ["XS", "S", "M", "L", "XL", "XXL"],
  "imageUrl": "https://DEINE-BILDER-URL/poloshirt.jpg",
  "active": true
}
```
`categoryId` muss exakt der Dokument-ID aus `categories` entsprechen. `price` ist eine Zahl in Euro. Produkte mit `active: false` werden nicht angezeigt.

### Dokument `settings/shop`
Dokument-ID: `shop`
```json
{
  "title": "Sammelbestellung November",
  "isOpen": true,
  "orderDeadline": "Firestore-Timestamp",
  "estimatedDelivery": "Firestore-Timestamp",
  "batchId": "sammelbestellung-2026-11"
}
```
Die beiden Datumsfelder müssen in Firestore als Timestamp gespeichert werden, nicht als Text.

### Collection `orders`
Wird automatisch beim Absenden angelegt. Enthält Bestellnummer, Benutzer-ID, E-Mail, Artikel, Größe, Menge, Einzelpreis, Gesamtpreis, Sammelbestellungs-ID, Bestellstatus und Zahlungsstatus.

## 3. Lokal testen
Die Seite benötigt einen Webserver, da JavaScript-Module verwendet werden. Zum Beispiel in VS Code die Erweiterung **Live Server** verwenden. `index.html` nicht direkt per Doppelklick (`file://`) öffnen.

## 4. Auf GitHub Pages veröffentlichen
1. Alle Dateien in ein GitHub-Repository hochladen.
2. Im Repository unter Settings > Pages den gewünschten Branch und `/ (root)` auswählen.
3. Speichern und die angezeigte GitHub-Pages-Adresse öffnen.

## Wichtige Hinweise vor dem echten Einsatz
- Die Beispiel-Firebase-Konfiguration muss ersetzt werden.
- Firestore-Regeln sind absichtlich so gesetzt, dass angemeldete Mitglieder keine Produkte oder Preise ändern können.
- Die gezeigten Regeln sind ein Startpunkt. Vor dem Produktiveinsatz sollte die Bestellvalidierung serverseitig erfolgen: Preise, aktive Produkte, Sammelbestellungsstatus und Mengen dürfen nicht allein vom Browser vertraut werden.
- Eine Bestellnummer im Browser ist eine vorläufige Kennung. Für garantierte Eindeutigkeit und verbindliche Preisberechnung sollte später eine Cloud Function die Bestellung anlegen.
- Das Frontend enthält noch keine Admin-Oberfläche und keine automatische Zahlungsbestätigung.
- Produktbilder sollten über eine dauerhaft erreichbare HTTPS-Adresse bereitgestellt werden, z. B. Firebase Storage.
