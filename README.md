# AkademiQ (eLecture)

**Yapay zekâ destekli, çok kiracılı kalite yönetim platformu.** Üniversitelerin kalite verilerini panolara dönüştürmesi ve YÖKAK Kurum İç Değerlendirme Raporu'nu (KİDR) ekipçe yazması için geliştirilmiştir.

> **Not:** Bu proje devam etmiyor. Kaynak kod inceleme amacıyla yayındadır; destek veya güncelleme beklemeyin.

![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![NestJS](https://img.shields.io/badge/NestJS-11-E0234E?logo=nestjs&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Prisma-4169E1?logo=postgresql&logoColor=white)
![Lisans](https://img.shields.io/badge/lisans-t%C3%BCm%20haklar%C4%B1%20sakl%C4%B1-lightgrey)

## Özellikler

- **Çok kiracılı yapı:** Her üniversitenin üyeleri, rolleri ve veritabanı ayrıdır. Üyelik ve rol her istekte sunucuda doğrulanır.
- **Veri içe aktarma:** ZIP, RAR veya Excel dosyaları üniversitenin kendi PostgreSQL veritabanına aktarılır.
- **Pano oluşturucu:** Canlı veriye bağlı KPI, grafik ve tablo kartları; karşılaştırma sayfası ve şablon yayınlama.
- **KİDR editörü:** Gerçek zamanlı ortak yazım, yapay zekâ ile düzeltme, analiz ve doldurma.
- **KİDR rapor paneli:** YÖKAK'ta yayımlanan raporların taranması ve bölüm bazında yan yana okunması.
- **İletişim:** Sesli arama, sohbet, ekran paylaşımı ve oturum kaydı (WebRTC).

## Teknoloji

| Katman | Kullanılanlar |
|--------|---------------|
| Web | React 19, Vite, Tailwind CSS, ECharts, TipTap, Yjs |
| API | NestJS, TypeScript, WebSocket |
| Veri | PostgreSQL, Prisma (çekirdek), `pg` (üniversite veritabanları) |
| Yapay zekâ | OpenAI uyumlu herhangi bir uç nokta (varsayılan: yerel LM Studio) |

```
apps/api          NestJS REST + WebSocket sunucusu, Prisma şeması, yönetim CLI'ı
apps/web          React tek sayfa uygulaması
packages/shared   Ortak tipler ve sabitler
```

## Kurulum (geliştirme)

Gereksinimler: Node.js 20+ ve bir PostgreSQL veritabanı.

```bash
git clone https://github.com/nFluDev/eLecture.git
cd eLecture
npm ci
cp .env.example .env
```

`.env` içinde en az `DATABASE_URL`, `JWT_SECRET` ve `ENCRYPTION_KEY` değerlerini doldurun. Ardından veritabanını hazırlayıp uygulamayı başlatın:

```bash
export DATABASE_URL="postgres://kullanici:sifre@localhost:5432/akademiq"
npm run prisma:generate
npm run build --workspace packages/shared
npm run prisma:deploy --workspace apps/api
npm run seed
npm run dev
```

Web arayüzü `http://localhost:5173`, API `http://localhost:3000/api` adresinde çalışır. `SMTP_HOST` boşsa doğrulama bağlantıları e-posta yerine sunucu konsoluna yazılır.

## Docker ile çalıştırma

İmaj, API ile derlenmiş web arayüzünü tek serviste sunar; açılışta migration ve seed adımlarını kendisi çalıştırır. `.env` dosyasında `PORT=3001`, `NODE_ENV=production` ve `APP_URL=http://localhost:3001` yapın; `DATABASE_URL` konteynerden erişilebilir olmalıdır.

```bash
docker build -t akademiq .
```

```bash
docker run --env-file .env -p 3001:3001 -v akademiq-data:/app/data akademiq
```

HTTPS arkasında yayınlarken `COOKIE_SECURE=true` kullanın.

## Yapılandırma

Tüm değişkenler açıklamalarıyla [.env.example](.env.example) dosyasındadır.

| Değişken | Açıklama |
|----------|----------|
| `DATABASE_URL` | Çekirdek PostgreSQL bağlantısı |
| `JWT_SECRET` | Oturum imzalama anahtarı (production'da zorunlu) |
| `ENCRYPTION_KEY` | Üniversite veritabanı adreslerini şifreler (`openssl rand -hex 32`) |
| `APP_URL` | E-posta bağlantıları ve CORS için genel adres |
| `AI_BASE_URL`, `AI_MODEL`, `AI_API_KEY` | Yapay zekâ sağlayıcısı |
| `SMTP_*` | E-posta gönderimi |
| `TURN_*` | NAT arkasındaki aramalar için TURN sunucusu |

## Yönetim

Üniversite yöneticiliği web arayüzünden değil, yalnızca sunucu terminalinden verilir:

```bash
npm run cli -- grant-admin --email kisi@universite.edu.tr --university "DEMO ÜNİVERSİTESİ"
```

Diğer komutlar için `npm run cli -- --help`.

## Güvenlik

Depoya `.env` veya gerçek anahtar eklemeyin. Bir güvenlik açığı bulursanız herkese açık issue açmak yerine depo sahibine özel olarak bildirin (GitHub **Security** sekmesi).

## Lisans

Tüm hakları saklıdır. Kod yalnızca inceleme için herkese açıktır; ayrıntılar [LICENSE](LICENSE) dosyasındadır.
