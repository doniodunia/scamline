# Scam Line – ortak sunucu

Oyun mantığı artık sunucuda çalışır. Kurucunun sekmesi arka planda kalsa da kimse gecikmez.

## Kendi bilgisayarında dene
```
npm install
npm start
```
Tarayıcıda `http://localhost:3000` aç. Aynı ağdaki arkadaşların `http://<senin-IP>:3000` ile girer.

## İnternete koy (arkadaşların uzaktan girsin)
Node.js çalıştıran herhangi bir yere yükle (Render, Railway, Fly.io, bir VPS...):
- Build: `npm install`   Start: `npm start`
- Klasör yapısı aynı kalmalı: `index.html`, `package.json`, `server/`
- Sunucu `PORT` ortam değişkenini kullanır. Verilen https adresini herkesle paylaş; oyun aynı adresten açılır.

`index.html`'i başka yerden (ör. GitHub Pages) açarsan: `index.html?server=wss://sunucu-adresin`
